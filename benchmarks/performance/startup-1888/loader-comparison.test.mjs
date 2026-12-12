import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const load = () => import('./loader-comparison.mjs');
const worker = resolve('benchmarks/performance/startup-1888/worker.mjs');
const entry = resolve('packages/core/dist/index.js');
const loader = createRequire(import.meta.url).resolve('tsx');
const hash = 'a'.repeat(64);
function response(args, overrides = {}) {
  const nodes = Number(args.at(-1));
  return { status: 0, stdout: JSON.stringify({ modulePath: entry, nodes, coreVersion: '1', nodeVersion: process.version,
    vectorHash: hash, pointCount: 120, importMs: 1, parsePrecheckMs: 2, simulateInclusiveMs: 3, resultMappingMs: 4,
    counters: { acceptedSteps: 1, rejectedSteps: 0, newtonIterations: 2, nrRetries: 0, lteRetries: 0 }, ...overrides }) };
}
function fixture() {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'loader-test-'));
  const output = join(dir, 'report.json');
  const args = ['--entry', entry, '--sizes', '10,100', '--rounds', '3', '--output', output];
  return { dir, output, args };
}
test('loader pairs use identical worker and entry, alternate order, and retain slower rows', async () => {
  const { main } = await load(); const f = fixture(); const calls = [];
  try {
    main(f.args, (command, args) => { calls.push([command, args]); return response(args, { importMs: args.includes('--import') ? 9 : 1 }); }, { loader, tsxVersion: '4.21.0' });
    assert.deepEqual(calls.map(x => x[1].includes('--import')), [false,true,true,false,false,true,false,true,true,false,false,true]);
    for (const [command, args] of calls) {
      assert.equal(command, process.execPath);
      assert.deepEqual(args.slice(-3), [worker, entry, args.at(-1)]);
      assert.deepEqual(args.slice(0, -3), args.includes('--import') ? ['--import', loader] : []);
    }
    const r = JSON.parse(readFileSync(f.output));
    assert.equal(r.tsxVersion, '4.21.0');
    assert.equal(r.sizes['10'].plainNode.metrics.importMs.median, 1);
    assert.equal(r.sizes['10'].tsxLoader.metrics.importMs.median, 9);
    assert.equal(r.sizes['10'].comparison.medianDifferenceMs.importMs, 8);
    assert.equal(r.sizes['100'].plainNode.vectorHash, hash);
    assert.match(r.sizes['10'].deck.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(r.sizes['10'].tsxLoader.invocation.args, ['--import', loader, worker, entry, '10']);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
test('fails closed on invalid flags, launcher failures, malformed samples and vector mismatches', async () => {
  const { main } = await load(); const f = fixture();
  try {
    const options = { loader, tsxVersion: '4.21.0' };
    for (const bad of [[], [...f.args, '--rounds', '0'], [...f.args, '--sizes', '10,10'], [...f.args, '--bogus', 'x'], [...f.args, '--entry']]) assert.throws(() => main(bad, () => { throw Error('unexpected launch'); }, options));
    assert.throws(() => main(f.args, () => ({ status: 1, stderr: 'loader failed' }), options), /failed/);
    assert.throws(() => main(f.args, () => ({ status: 0, stdout: '{}' }), options), /invalid/);
    assert.throws(() => main(f.args, (_cmd, args) => response(args, { vectorHash: args.includes('--import') ? 'b'.repeat(64) : hash }), options), /mismatch/);
    assert.throws(() => main(f.args, () => response([], {}), { loader: '/missing/loader', tsxVersion: '4.21.0' }), /loader/);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
