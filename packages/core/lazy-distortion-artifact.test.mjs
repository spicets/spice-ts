import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve('packages/core');
const deck = `RC lazy distortion test\nV1 in 0 1\nR1 in out 1k\nC1 out 0 1u\n.op\n.tran 1u 5u\n.end`;

test('built ESM import, parse and ordinary analyses defer distortion runtime', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'lazy-distortion-'));
  try {
    const log = resolve(dir, 'loaded');
    const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
    const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
    const script = `import { register } from 'node:module'; register(${JSON.stringify(hook)});
      const { parse, simulate } = await import(${JSON.stringify(entry)});
      parse(${JSON.stringify(deck)}); await simulate(${JSON.stringify(deck)});`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
    });
    assert.equal(child.status, 0, child.stderr);
    const files = [...new Set(readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath))]
      .filter(path => path.startsWith(`${root}/dist/`));
    const bytes = files.reduce((total, path) => total + statSync(path).size, 0);
    const sources = files.flatMap(path => JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
    console.log(`evaluated dist bytes: ${bytes}`);
    assert.ok(!sources.some(source => source.endsWith('/analysis/distortion.ts')), 'distortion runtime loaded eagerly');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('built ESM and CJS preserve diode products in direct and interpreted control runs', async () => {
  const esm = await import(pathToFileURL(resolve(root, 'dist/index.js')).href);
  const cjs = createRequire(import.meta.url)(resolve(root, 'dist/index.cjs'));
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort());
  // Self-authored MIT deck, hash captured from the unchanged freshly built base.
  const common = `Diode distortion comparison - self authored MIT\nV1 in 0 DC 0 DISTOF1 1 DISTOF2 0.1\nR1 in out 1k\nD1 out 0 DM\n.model DM D\n`;
  const direct = common + `.disto dec 2 1k 10k 0.9\n.end\n`;
  const control = common + `.control\nset filetype=ascii\ndisto dec 2 1k 10k 0.9\nquit\n.endc\n.end\n`;
  for (const engine of [esm, cjs]) for (const input of [direct, control]) for (let i = 0; i < 2; i++) {
    const result = await engine.simulate(input);
    const d = result.distortion;
    assert.ok(d);
    const values = { frequencies: d.frequencies, products: d.products, vectors: d.products.map(p => ({
      product: p, voltages: d.voltageNames(p).map(n => [n, d.voltage(n, p)]),
      currents: d.currentNames(p).map(n => [n, d.current(n, p)]),
    })) };
    assert.equal(createHash('sha256').update(JSON.stringify(values)).digest('hex'),
      'fd70f62452beceb004d16c56bf356850b333a8877436d7e338b2ee5cd16bf21c');
  }
});
