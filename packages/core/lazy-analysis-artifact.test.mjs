import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { m2Netlist } from '../../benchmarks/performance/scaling-m2-fixture.mjs';

const root = resolve('packages/core');

test('built ESM import and RC1000 parse defer analysis solvers', async () => {
  const generated = m2Netlist('rc-ladder-tran', 1000);
  const input = generated.netlist.replace(/\.end\s*$/, `.save v(${generated.probe})\n.end\n`);
  assert.equal(createHash('sha256').update(input).digest('hex'), 'fba1bc892ddc98276eb21c68ecca41582c07ddf05dcd56ccbebcbc22294d786b');
  const dir = mkdtempSync(resolve(tmpdir(), 'lazy-analysis-parse-'));
  try {
    const log = resolve(dir, 'loaded');
    const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
    const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
    const script = `import { register } from 'node:module'; register(${JSON.stringify(hook)});
      const { parse } = await import(${JSON.stringify(entry)}); parse(${JSON.stringify(input)});`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
    });
    assert.equal(child.status, 0, child.stderr);
    const sources = readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath)
      .filter(path => path.startsWith(`${root}/dist/`)).flatMap(path => JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
    for (const solver of ['sensitivity', 'pole-zero']) {
      assert.ok(!sources.some(source => source.endsWith(`/analysis/${solver}.ts`)), `${solver} runtime loaded eagerly`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const cases = [
  ['.sens v(out)', 'sensitivity', 'e29149fb9cf3c9c75de050ec1cfb4a1eb079e180fcc2e4123eeb971e90fe889e'],
  ['.sens v(out) ac dec 1 10 1000', 'sensitivity', '89a72138ae49cab26fc4bb22afb63500c32e25689f6652395b30d14569927eca'],
  ['.pz in 0 out 0 vol pz', 'pole-zero', 'f2ab913203056f8dce570bd15bc03467e1dd2cf65f8bdfb4ce35eb50446039e1'],
];
const deck = card => `test\nV1 in 0 dc 1 ac 1\nR1 in out 1k\nR2 out 0 1k\nC1 out 0 1u\n${card}\n.end`;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

for (const [card, solver, expected] of cases) {
  test(`built ESM loads ${card} runtime on execution`, () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'lazy-analysis-'));
    try {
      const log = resolve(dir, 'loaded');
      const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
      const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
      const script = `import { register } from 'node:module'; register(${JSON.stringify(hook)});
        const { simulate } = await import(${JSON.stringify(entry)});
        const result = await simulate(${JSON.stringify(deck(card))});
        console.log(JSON.stringify(result.sensitivity ?? result.poleZero));`;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
      });
      assert.equal(child.status, 0, child.stderr);
      assert.equal(digest(JSON.parse(child.stdout)), expected);
      const owned = readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath)
        .filter(path => path.startsWith(`${root}/dist/`)).flatMap(path => JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
      assert.ok(owned.some(source => source.endsWith(`/analysis/${solver}.ts`)));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test('ESM and CommonJS preserve exports, results, errors and repeated-call isolation', async () => {
  const esm = await import(pathToFileURL(resolve(root, 'dist/index.js')).href);
  const cjs = createRequire(import.meta.url)(resolve(root, 'dist/index.cjs'));
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  for (const engine of [esm, cjs]) {
    for (const [card, , expected] of cases) {
      for (let i = 0; i < 2; i++) {
        const result = await engine.simulate(deck(card));
        assert.equal(digest(result.sensitivity ?? result.poleZero), expected);
      }
    }
    await assert.rejects(engine.simulate(deck('.sens i(missing)')), {
      name: 'InvalidCircuitError', message: ".sens current output 'missing' must name an independent voltage source",
    });
  }
});
