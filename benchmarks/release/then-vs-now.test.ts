import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serialize } from 'node:v8';
import { median, summarize, renderHeadline, POLICY, SCALING_SIZES, roundOrder, workerArguments, bounded, prepareAdapter } from './then-vs-now.js';
import { runNativeSpiceTs, type ClassicCircuit, type EngineExecution } from '../corpus/classic/report.js';

// Use the CLI's read-only planner, not `status`: status also checks changed files
// against the base branch and rejects a valid empty post-release plan.
const require = createRequire(import.meta.url);
const cliRequire = createRequire(require.resolve('@changesets/cli/package.json'));
const getReleasePlan = cliRequire('@changesets/get-release-plan').default;

function assertNoUiMajor(plan: { releases: { name: string; type: string }[] }) {
  const ui = plan.releases.find(entry => entry.name === '@spice-ts/ui');
  if (ui) assert.ok(['none', 'patch', 'minor'].includes(ui.type), JSON.stringify(ui));
}

test('release plan avoids a peer-only UI major without running changeset version', async () => {
  const plan = await getReleasePlan(process.cwd());
  for (const name of ['@spice-ts/core', '@spice-ts/mcp']) {
    const current = JSON.parse(readFileSync(`packages/${name.split('/')[1]}/package.json`, 'utf8'));
    const release = plan.releases.find((entry: { name: string }) => entry.name === name);
    if (current.version === '0.3.0' && release) assert.equal(release.newVersion, '0.4.0');
  }
  assertNoUiMajor(plan);
});

test('release policy handles empty plans and guards a pending in-range peer update', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'release-plan-'));
  try {
    mkdirSync(join(directory, '.changeset'));
    const config = JSON.parse(readFileSync('.changeset/config.json', 'utf8'));
    config.ignore = [];
    writeFileSync(join(directory, '.changeset/config.json'), JSON.stringify(config));
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ private: true, workspaces: ['packages/*'] }));
    writeFileSync(join(directory, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    for (const name of ['core', 'ui']) {
      mkdirSync(join(directory, 'packages', name), { recursive: true });
      const manifest = JSON.parse(readFileSync(`packages/${name}/package.json`, 'utf8'));
      // Recreate the pre-release peer relationship without changing repository manifests.
      manifest.version = '0.3.0';
      writeFileSync(join(directory, 'packages', name, 'package.json'), JSON.stringify(manifest));
    }
    const empty = await getReleasePlan(directory);
    assert.deepEqual(empty.changesets, []);
    assert.deepEqual(empty.releases, []);
    assertNoUiMajor(empty);

    writeFileSync(join(directory, '.changeset/core-minor.md'), '---\n"@spice-ts/core": minor\n---\nTest peer-only release policy.\n');
    const pending = await getReleasePlan(directory);
    assert.equal(pending.changesets.length, 1);
    assert.equal(pending.releases.find((entry: { name: string }) => entry.name === '@spice-ts/core').newVersion, '0.4.0');
    assertNoUiMajor(pending);

    // Prove the guard rejects the peer-only major produced without this policy.
    config.___experimentalUnsafeOptions_WILL_CHANGE_IN_PATCH.onlyUpdatePeerDependentsWhenOutOfRange = false;
    writeFileSync(join(directory, '.changeset/config.json'), JSON.stringify(config));
    const unsafe = await getReleasePlan(directory);
    assert.equal(unsafe.releases.find((entry: { name: string }) => entry.name === '@spice-ts/ui').type, 'major');
    assert.throws(() => assertNoUiMajor(unsafe));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function execution(value: number): EngineExecution {
  return { status: 'success', convergence: 'converged', analyses: [{ type: 'op', plotName: 'Operating Point',
    series: { grid: [0], signals: { 'v(out)': [{ re: value, im: 0 }] } } }] };
}

test('spice-ts workers never inherit parent loader arguments', () => {
  for (const engine of ['baseline', 'candidate'] as const) {
    const args = workerArguments(engine, 'job', 'result', 'adapter');
    assert.match(args[0], /release-worker\.mjs$/);
    assert.deepEqual(args.slice(1), ['job', 'result', 'adapter']);
    assert.ok(args.every(arg => !arg.includes('tsx') && !arg.startsWith('--import') && !arg.startsWith('--loader')));
  }
});

test('opt-in plain Node worker reports four phases without changing execution', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-phase-test-'));
  try {
    const adapter = prepareAdapter(dir);
    const job = { input: Buffer.from('resistor\nV1 in 0 1\nR1 in 0 1k\n.op\n.end\n'), circuit: { analyses: ['op'] } as ClassicCircuit,
      engine: 'candidate' as const, coreModule: pathToFileURL(resolve('packages/core/dist/index.js')).href };
    const ordinary = bounded(job, dir, 30000, adapter);
    const measured = bounded({ ...job, phases: true }, dir, 30000, adapter);
    assert.deepEqual(measured.execution, ordinary.execution);
    assert.equal(ordinary.phases, undefined);
    assert.deepEqual(Object.keys(measured.phases!).sort(), ['importMs', 'mapMs', 'parseMs', 'simulateMs']);
    for (const value of Object.values(measured.phases!)) assert.ok(Number.isFinite(value) && value >= 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opt-in rejects missing or malformed phase receipts and preserves worker errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-invalid-phase-'));
  try {
    const job = { input: Buffer.from('deck'), circuit: { analyses: ['op'] } as ClassicCircuit,
      engine: 'candidate' as const, coreModule: 'unused', phases: true };
    for (const emitted of [[], [['importMs', -1], ['parseMs', 1], ['simulateMs', 1], ['mapMs', 1]],
      [['importMs', null], ['parseMs', 1], ['simulateMs', 1], ['mapMs', 1]]]) {
      const adapter = join(dir, 'fake.mjs');
      writeFileSync(adapter, `export async function runNativeSpiceTs(a, b, options) { for (const [k,v] of ${JSON.stringify(emitted)}) options.phaseObserver(k,v); return {status: 'failed', convergence: 'not-run', analyses: [], error: 'original error'} }`);
      const result = bounded(job, dir, 30000, adapter);
      assert.equal(result.execution.status, 'failed');
      assert.match(result.execution.error!, /invalid phase receipt/);
      assert.match(result.execution.error!, /original error/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('plain Node worker returns the existing adapter result and reports child failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-worker-test-'));
  try {
    const adapter = prepareAdapter(dir);
    const circuit = { analyses: ['op'] } as ClassicCircuit;
    const job = { input: Buffer.from('resistor\nV1 in 0 1\nR1 in 0 1k\n.op\n.end\n'), circuit,
      engine: 'candidate' as const, coreModule: pathToFileURL(resolve('packages/core/dist/index.js')).href };
    const result = bounded(job, dir, 30000, adapter);
    assert.equal(result.execution.status, 'success');
    assert.equal(result.execution.analyses[0].series.signals['v(in)'][0].re, 1);
    assert.deepEqual(result.execution, await runNativeSpiceTs(job.input, circuit, { coreModule: job.coreModule }));
    assert.deepEqual(bounded({ ...job, engine: 'baseline' }, dir, 30000, adapter).execution, result.execution);
    const failure = bounded(job, dir, 30000, join(dir, 'missing.mjs'));
    assert.equal(failure.execution.status, 'failed');
    assert.match(failure.execution.error!, /child exit=/);
    const malformed = join(dir, 'malformed.mjs');
    writeFileSync(malformed, 'export async function runNativeSpiceTs() { return null; }');
    const invalid = bounded(job, dir, 30000, malformed);
    assert.equal(invalid.execution.status, 'failed');
    assert.match(invalid.execution.error!, /invalid worker receipt/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('worker rejects malformed jobs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-worker-invalid-'));
  try {
    const input = join(dir, 'job');
    writeFileSync(input, serialize({ engine: 'candidate' }));
    const child = spawnSync(process.execPath, workerArguments('candidate', input, join(dir, 'result'), 'unused'), { encoding: 'utf8' });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /invalid release worker job/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('scaling uses small sizes and alternates execution order every round', () => {
  assert.deepEqual(SCALING_SIZES.slice(0, 3), [10, 100, 1000]);
  assert.deepEqual(roundOrder(0), ['baseline', 'candidate', 'ngspice']);
  assert.deepEqual(roundOrder(1), ['ngspice', 'candidate', 'baseline']);
  assert.deepEqual(roundOrder(2), roundOrder(0));
});

test('scaling headline uses wall medians and reports worker runtime separately', () => {
  const summary = summarize(execution(1), execution(1));
  const sample = { repeat: 0, order: ['baseline', 'candidate', 'ngspice'] as const,
    baseline: { ...summary, runtimeMs: 1, wallMs: 10 },
    candidate: { ...summary, runtimeMs: 2, wallMs: 20 },
    ngspice: { status: 'success' as const, runtimeMs: 3, wallMs: 30 } };
  const samples = Array.from({ length: 7 }, (_, repeat) => ({ ...sample, repeat, order: [...sample.order] }));
  const text = renderHeadline({ environment: { rounds: 7 }, rows: [], scaling: [{ name: 'rc-10', requestedNodes: 10, actualNodes: 10, sha256: '', samples }] });
  assert.match(text, /baseline median wallMs/);
  assert.match(text, /runtimeMs/);
  assert.match(text, /rc-10 \| 10\.00 \| 20\.00 \| 30\.00/);
  assert.match(text, /1\.00 \| 2\.00 \| 3\.00/);
});

test('legacy scaling reports three runtime medians without inventing wall timings', () => {
  const run = { status: 'success', runtimeMs: 12 };
  const samples = Array.from({ length: 3 }, () => ({ baseline: run, candidate: run, ngspice: run }));
  const report = JSON.parse(JSON.stringify({ environment: {}, rows: [], scaling: [{ name: 'legacy', samples }] }));
  assert.match(renderHeadline(report), /legacy \| unavailable \| unavailable \| unavailable \| — \| — \| 12\.00 \| 12\.00 \| 12\.00/);
  report.scaling[0].samples.pop();
  assert.match(renderHeadline(report), /legacy \| failed\/timeout/);
});

test('a trailing rounds flag is rejected before reading the baseline', () => {
  const result = spawnSync(process.execPath, [...process.execArgv, 'benchmarks/release/then-vs-now.ts',
    '--baseline', '/nonexistent/index.js', '--output', '../out', '--rounds'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid --rounds/);
});

test('medians keep empty samples unavailable', () => {
  assert.equal(median([]), null);
  assert.equal(median([90, 10, 20]), 20);
  assert.equal(median([2, 4]), 3);
});

test('one global matching policy rejects missing plots, failures and large errors', () => {
  assert.equal(summarize(execution(1), execution(1)).matched, true);
  assert.equal(summarize(execution(1 + POLICY.relativeMax / 2), execution(1)).matched, true);
  assert.equal(summarize(execution(1.1), execution(1)).matched, false);
  assert.equal(summarize(execution(0.5e-6), execution(0)).matched, true);
  assert.equal(summarize(execution(2e-6), execution(0)).matched, false);
  const missing: EngineExecution = { status: 'unsupported', convergence: 'not-run', analyses: [] };
  assert.equal(summarize(missing, execution(1)).matched, false);
  assert.equal(summarize(execution(1), missing).matched, false);
  assert.equal(summarize(execution(Number.NaN), execution(1)).matched, false);
});

test('voltage headline does not label pole frequencies or noise densities as volts', () => {
  const summary = summarize(execution(3), execution(1));
  const signals = [...summary.signals, ...summary.signals.map(signal => ({ ...signal, key: 'pz:1:v(zero(1))',
    ...(signal.status === 'compared' ? { absoluteError: { max: 9000, rms: 9000 } } : {}) }))];
  const run = { ...summary, signals, runtimeMs: 1, wallMs: 2 };
  const text = renderHeadline({ environment: {}, rows: [{ name: 'test', sha256: '', baseline: run, candidate: run,
    ngspice: { status: 'success', runtimeMs: 1, wallMs: 2 } }], scaling: [] });
  assert.match(text, /absolute max \(V\) \| 2\.000000e\+0/);
});
