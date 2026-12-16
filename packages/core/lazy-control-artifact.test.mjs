import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { measureImportFootprint } from '../../benchmarks/performance/issue-1204/import-footprint.mjs';

const root = resolve('packages/core');
const deck = `control test
V1 in 0 1
R1 in 0 1k
.control
let x = 1
op
echo hello
.endc
.end`;

test('built ESM import and RC1000 parse do not load the interpreter', async () => {
  const footprint = await measureImportFootprint(resolve(root, 'dist/index.js'), root);
  const sources = footprint.files.flatMap(({ path }) => {
    const map = JSON.parse(readFileSync(resolve(root, `${path}.map`), 'utf8'));
    return map.sources;
  });
  assert.ok(!sources.some(source => source.endsWith('/control/interpreter.ts')), 'loaded output contains the control interpreter');
});

test('ESM control execution loads the interpreter and runs an analysis', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'lazy-control-'));
  try {
    const log = resolve(dir, 'loaded');
    const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
    const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
    const script = `import { register } from 'node:module';
      register(${JSON.stringify(hook)});
      const { simulate } = await import(${JSON.stringify(entry)});
      const result = await simulate(${JSON.stringify(deck)});
      if (result.control.runs[0].result.dc.voltage('in') !== 1 || result.control.output[0] !== 'hello') throw Error('incorrect control result');`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
    });
    assert.equal(child.status, 0, child.stderr);
    const loaded = readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath);
    const owned = loaded.filter(path => path.startsWith(`${root}/dist/`)).flatMap(path =>
      JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
    assert.ok(owned.some(source => source.endsWith('/control/interpreter.ts')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CommonJS and ESM preserve the same runtime exports and execute control', async () => {
  const esm = await import(pathToFileURL(resolve(root, 'dist/index.js')).href);
  const cjs = createRequire(import.meta.url)(resolve(root, 'dist/index.cjs'));
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  for (const engine of [esm, cjs]) {
    const result = await engine.simulate(deck);
    assert.deepEqual(result.control.output, ['hello']);
    assert.equal(result.control.runs[0].result.dc.voltage('in'), 1);
  }
});
