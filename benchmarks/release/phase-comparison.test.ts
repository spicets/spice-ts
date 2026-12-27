import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { bounded, prepareAdapter, workerArguments } from './then-vs-now.js';
import type { ClassicCircuit } from '../corpus/classic/report.js';
import { m2Schedule, normalizePackages, validateResult, rotatedOrder, summarizeM2 } from './phase-comparison.js';

test('M2 engine positions are balanced for each workload across nine rounds', () => {
  const schedule = [...m2Schedule()];
  for (let workload = 0; workload < 4; workload++) {
    const entries = schedule.filter(entry => entry.workload === workload);
    assert.equal(entries.length, 27);
    for (const name of ['baseline', 'candidate', 'tsx']) {
      const positions = [0, 0, 0];
      for (let round = 0; round < 9; round++) {
        const order = entries.filter(entry => entry.round === round).map(entry => entry.name);
        assert.equal(order.length, 3);
        const position = order.indexOf(name);
        assert.notEqual(position, -1);
        positions[position]++;
      }
      assert.deepEqual(positions, [3, 3, 3], `workload ${workload}, ${name}`);
    }
  }
});

test('M2 summary rejects an incomplete workload matrix', () => {
  assert.throws(() => summarizeM2([]), /four|workload/i);
});

const ids = ['resistor-mesh-op-100', 'resistor-mesh-op-1000', 'rc-ladder-tran-1000', 'cmos-inverter-chain-tran-100'];
function matrix() {
  return ids.map(id => ({ id, deckSha256: 'a'.repeat(64), samples: Object.fromEntries(['baseline', 'candidate', 'candidate-with-tsx'].map(engine => [engine, Array.from({ length: 9 }, (_, i) => ({ round: i + 1, runtimeMs: 1, wallMs: engine === 'candidate' ? 2 : 1, phases: { importMs: 1, parseMs: 1, simulateMs: 1, mapMs: 1 }, hash: 'b'.repeat(64) }))])) }));
}

test('M2 summary detects losses and rejects duplicate workloads and invalid receipts', () => {
  assert.equal(summarizeM2(matrix()).allColdWallMediansAtMostBaseline, false);
  const duplicate = matrix(); duplicate[1].id = duplicate[0].id;
  assert.throws(() => summarizeM2(duplicate), /workload/);
  const missingPhase = matrix(); delete (missingPhase[0].samples.baseline[0].phases as Partial<typeof missingPhase[0]['samples']['baseline'][0]['phases']>).mapMs;
  assert.throws(() => summarizeM2(missingPhase), /phase/);
  const nonfinite = matrix(); nonfinite[0].samples.candidate[0].phases.parseMs = Infinity;
  assert.throws(() => summarizeM2(nonfinite), /phase/);
  const unstable = matrix(); unstable[0].samples['candidate-with-tsx'][0].hash = 'c'.repeat(64);
  assert.throws(() => summarizeM2(unstable), /unstable/);
});

test('M2 mode rejects a wrong baseline before sampling', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wrong-baseline-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@spice-ts/core', version: '0.3.0' }));
    const child = spawnSync(process.execPath, [...process.execArgv, resolve('benchmarks/release/phase-comparison.ts'), '--m2', dir, join(dir, 'out.json')], { encoding: 'utf8' });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /0\.4\.0/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('plain Node worker arguments exclude loaders and a small real OP child returns four phases', () => {
  const args = workerArguments('candidate', 'job', 'output', 'adapter');
  assert.ok(!args.some(arg => /tsx|--import|--loader/.test(arg)));
  const dir = mkdtempSync(join(tmpdir(), 'phase-smoke-'));
  try {
    const adapter = prepareAdapter(dir);
    const receipt = bounded({ input: Buffer.from('* smoke\nV1 a 0 1\nR1 a 0 1k\n.op\n.end\n'), circuit: { id: 'smoke', localPath: 'smoke.cir', analyses: ['op'] } as ClassicCircuit, engine: 'candidate', coreModule: pathToFileURL(resolve('packages/core/dist/index.js')).href, phases: true }, dir, 30000, adapter);
    assert.equal(receipt.execution.status, 'success', receipt.execution.error);
    assert.deepEqual(receipt.execution.analyses.map(analysis => analysis.type), ['op']);
    assert.deepEqual(receipt.execution.analyses[0].series.signals['v(a)'], [{ re: 1, im: 0 }]);
    for (const phase of ['importMs', 'parseMs', 'simulateMs', 'mapMs'] as const) assert.ok(Number.isFinite(receipt.phases?.[phase]) && receipt.phases![phase] >= 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('normalizes both versions into equivalent module package layouts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-layout-test-'));
  try {
    for (const [name, version] of [['old', '0.3.0'], ['new', '0.4.0']]) {
      mkdirSync(join(dir, name, 'dist'), { recursive: true });
      writeFileSync(join(dir, name, 'dist/index.js'), 'export const value = 1;');
      writeFileSync(join(dir, name, 'package.json'), JSON.stringify({ name: '@spice-ts/core', version, type: 'module' }));
    }
    const result = normalizePackages(join(dir, 'old'), join(dir, 'new'), join(dir, 'scratch'));
    for (const path of [result.baseline, result.candidate]) {
      assert.match(path, /node_modules\/@spice-ts\/core\/dist\/index\.js$/);
      assert.equal(JSON.parse(readFileSync(join(path, '../../package.json'), 'utf8')).type, 'module');
    }
    assert.equal(result.baseline.replace('/baseline/', '/candidate/'), result.candidate);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rotates all three labels and refuses a changed candidate hash', () => {
  assert.deepEqual(rotatedOrder(0), ['baseline', 'candidate', 'tsx']);
  assert.deepEqual(rotatedOrder(1), ['candidate', 'tsx', 'baseline']);
  assert.deepEqual(rotatedOrder(2), ['tsx', 'baseline', 'candidate']);
  assert.throws(() => validateResult({ status: 'success' }, 'not-the-hash'), /hash mismatch/);
});
