import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve('packages/core');
const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
const deck = `divider
V1 1 0 10
R1 1 2 1k
R2 2 0 1k
.op
.step param R2 list 1k 2k 3k 4k
.end`;

function run(action) {
  const dir = mkdtempSync(resolve(tmpdir(), 'lazy-step-'));
  try {
    const log = resolve(dir, 'loaded');
    const script = `import { register } from 'node:module';
      register(${JSON.stringify(hook)});
      const engine = await import(${JSON.stringify(entry)});
      const deck = ${JSON.stringify(deck)};
      ${action}`;
    const scriptPath = resolve(dir, 'child.mjs');
    writeFileSync(scriptPath, script);
    const child = spawnSync(process.execPath, [scriptPath], {
      encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
    });
    assert.equal(child.status, 0, child.stderr);
    return readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath)
      .filter(path => path.startsWith(`${root}/dist/`))
      .flatMap(path => JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const runtime = sources => sources.filter(source => /\/analysis\/step-(parallel|scheduler)\.ts$/.test(source));
for (const [name, action] of [
  ['import', ''],
  ['OP', "await engine.simulate('op\\nV1 1 0 1\\nR1 1 0 1k\\n.op\\n.end');"],
  ['TRAN', "await engine.simulate('tran\\nV1 1 0 1\\nR1 1 0 1k\\nC1 1 0 1u\\n.tran 1u 10u\\n.end');"],
  ['serial step', 'await engine.simulate(deck);'],
  ['include resolver fallback', `await engine.simulate(deck, {
    resolveInclude: async () => { throw Error('unexpected include'); },
    stepWorkers: { workerFactory: async () => { throw Error('unexpected worker'); } },
  });`],
  ['external backend', `
    const result = await engine.simulate(deck, { simulator: { simulate: async () => ({ marker: 42 }) },
      stepWorkers: { workerFactory: async () => { throw Error('unexpected worker'); } } });
    if (result.marker !== 42) throw Error('external backend was not used');`],
]) {
  test(`${name} does not load parallel step runtime`, () => {
    assert.deepEqual(runtime(run(action)), []);
  });
}

test('requested real workers load runtime and preserve ordered results', () => {
  const sources = run(`
    const serial = await engine.simulate(deck);
    const parallel = await engine.simulate(deck, { stepWorkers: { maxWorkers: 2 } });
    const values = result => result.steps.map(step => [step.paramValue, step.dc.voltage('2')]);
    if (JSON.stringify(values(serial)) !== JSON.stringify(values(parallel))) throw Error('step results differ');
  `);
  assert.ok(runtime(sources).some(source => source.endsWith('/analysis/step-parallel.ts')));
  assert.ok(runtime(sources).some(source => source.endsWith('/analysis/step-scheduler.ts')));
});

test('ESM and CJS runtime exports remain identical', async () => {
  const esm = await import(entry);
  const cjs = createRequire(import.meta.url)(resolve(root, 'dist/index.cjs'));
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
});
