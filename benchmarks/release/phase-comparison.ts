#!/usr/bin/env tsx
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bounded, prepareAdapter, summarize } from './then-vs-now.js';
import { m2Netlist } from '../performance/scaling-m2-fixture.mjs';
import { statistics } from '../performance/startup-1888/paired-runner.mjs';
import { measureImportFootprint } from '../performance/issue-1204/import-footprint.mjs';
import type { ClassicCircuit, EngineExecution } from '../corpus/classic/report.js';

const DECK_HASH = 'fba1bc892ddc98276eb21c68ecca41582c07ddf05dcd56ccbebcbc22294d786b';
const CANDIDATE_HASH = 'c6650c94ecfe01f7a47b0a3674ae766cdc8678942b61da25d148881cbbcb9b92';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export function normalizePackages(baseline: string, candidate: string, scratch: string): { baseline: string; candidate: string } {
  const result = {} as { baseline: string; candidate: string };
  for (const [name, source] of [['baseline', baseline], ['candidate', candidate]] as const) {
    const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
    if (manifest.name !== '@spice-ts/core' || manifest.type !== 'module') throw new Error('expected ESM core package');
    const dest = join(scratch, name, 'node_modules', '@spice-ts', 'core');
    mkdirSync(dest, { recursive: true });
    cpSync(join(source, 'dist'), join(dest, 'dist'), { recursive: true });
    writeFileSync(join(dest, 'package.json'), JSON.stringify({ name: '@spice-ts/core', version: manifest.version, type: 'module' }));
    result[name] = join(dest, 'dist', 'index.js');
  }
  return result;
}

export function rotatedOrder(round: number): string[] {
  const names = ['baseline', 'candidate', 'tsx'];
  return names.map((_, i) => names[(i + round) % names.length]);
}
export function validateResult(execution: unknown, expected: string): string {
  const actual = hash(JSON.stringify(execution));
  if (actual !== expected) throw Error(`result hash mismatch: expected ${expected}, observed ${actual}`);
  return actual;
}

const M2_WORKLOADS = [
  ['resistor-mesh-op', 100, 'op'], ['resistor-mesh-op', 1000, 'op'],
  ['rc-ladder-tran', 1000, 'tran'], ['cmos-inverter-chain-tran', 100, 'tran'],
] as const;
export function* m2Schedule() {
  for (let round = 0; round < 9; round++) for (let index = 0; index < M2_WORKLOADS.length; index++) {
    for (const name of rotatedOrder(round + index)) {
      yield { round, workload: (index + round) % M2_WORKLOADS.length, name };
    }
  }
}
const PHASES = ['importMs', 'parseMs', 'simulateMs', 'mapMs'] as const;
const ENGINES = ['baseline', 'candidate', 'candidate-with-tsx'] as const;
type Sample = { round: number; runtimeMs: number; wallMs: number; phases: Record<string, number>; hash: string };
type M2Row = { id: string; deckSha256: string; samples: Record<string, Sample[]> };

export function summarizeM2(rows: M2Row[]) {
  const ids = M2_WORKLOADS.map(([name, size]) => `${name}-${size}`);
  if (!Array.isArray(rows) || rows.length !== 4 || new Set(rows.map(row => row.id)).size !== 4 || ids.some(id => !rows.some(row => row.id === id))) {
    throw Error('expected four unique M2 workloads');
  }
  const summary = ids.map(id => {
    const row = rows.find(value => value.id === id)!;
    if (!/^[a-f0-9]{64}$/.test(row.deckSha256)) throw Error(`${id}: invalid deck hash`);
    const metrics = Object.fromEntries(ENGINES.map(engine => {
      const samples = row.samples?.[engine];
      if (!Array.isArray(samples) || samples.length !== 9 || new Set(samples.map(sample => sample.round)).size !== 9 || samples.some(sample => !Number.isInteger(sample.round) || sample.round < 1 || sample.round > 9)) throw Error(`${id}: invalid ${engine} samples`);
      if (samples.some(sample => !/^[a-f0-9]{64}$/.test(sample.hash)) || new Set(samples.map(sample => sample.hash)).size !== 1) throw Error(`${id}: unstable ${engine} result hashes`);
      if (samples.some(sample => [sample.runtimeMs, sample.wallMs, ...PHASES.map(phase => sample.phases?.[phase])].some(value => !Number.isFinite(value) || value < 0))) throw Error(`${id}: invalid ${engine} phase or timing`);
      return [engine, { wallMs: statistics(samples.map(sample => sample.wallMs)), runtimeMs: statistics(samples.map(sample => sample.runtimeMs)), phases: Object.fromEntries(PHASES.map(phase => [phase, statistics(samples.map(sample => sample.phases[phase]))])) }];
    }));
    const baseline = metrics.baseline.wallMs.median;
    const candidate = metrics.candidate.wallMs.median;
    if (!(baseline > 0)) throw Error(`${id}: invalid baseline median`);
    return { id, metrics, candidateBaselineWallRatio: candidate / baseline, slower: candidate > baseline };
  });
  return { summary, allColdWallMediansAtMostBaseline: summary.every(row => !row.slower) };
}

async function runM2(baseline: string, output: string) {
  const baselineRoot = resolve(baseline);
  const manifest = JSON.parse(readFileSync(join(baselineRoot, 'package.json'), 'utf8'));
  if (manifest.name !== '@spice-ts/core' || manifest.version !== '0.4.0') throw Error('expected npm baseline @spice-ts/core 0.4.0');
  const lock = JSON.parse(readFileSync(resolve(baselineRoot, '../../../package-lock.json'), 'utf8'));
  const locked = Object.entries(lock.packages as Record<string, { version?: string; integrity?: string }>).filter(([key, value]) => key.endsWith('node_modules/@spice-ts/core') && value.version === '0.4.0');
  if (locked.length !== 1 || !locked[0][1].integrity) throw Error('expected exactly one locked npm core 0.4.0 with integrity');
  const dir = mkdtempSync(join(tmpdir(), 'release-m2-phases-'));
  try {
    const entries = normalizePackages(baselineRoot, resolve('packages/core'), dir);
    const adapter = prepareAdapter(dir);
    const require = createRequire(import.meta.url);
    const loader = require.resolve('tsx');
    const rows = M2_WORKLOADS.map(([name, size, analysis]) => {
      const generated = m2Netlist(name, size);
      const input = Buffer.from(generated.netlist.replace(/\.end\s*$/, `.save v(${generated.probe})\n.end\n`));
      const id = `${name}-${size}`;
      return { id, input, probe: generated.probe, actualNodes: generated.actualNodes, deckSha256: hash(input), circuit: { id, localPath: `${id}.cir`, analyses: [analysis] } as ClassicCircuit, samples: { baseline: [], candidate: [], 'candidate-with-tsx': [] } as Record<string, Sample[]> };
    });
    for (const { round, workload, name } of m2Schedule()) {
      const row = rows[workload];
      const engine = name === 'baseline' ? 'baseline' : 'candidate';
      const receipt = bounded({ input: row.input, circuit: row.circuit, engine, coreModule: pathToFileURL(entries[engine]).href, phases: true }, dir, 120000, adapter, name === 'tsx' ? loader : undefined);
      if (receipt.execution.status !== 'success' || !receipt.phases) throw Error(`${row.id} ${name} failed: ${receipt.execution.error ?? 'missing phases'}`);
      row.samples[name === 'tsx' ? 'candidate-with-tsx' : name].push({ round: round + 1, runtimeMs: receipt.runtimeMs, wallMs: receipt.wallMs, phases: { ...receipt.phases }, hash: hash(JSON.stringify(receipt.execution)) });
    }
    const resultRows = rows.map(({ id, deckSha256, probe, actualNodes, samples }) => ({ id, deckSha256, probe, actualNodes, samples }));
    const footprints = Object.fromEntries(await Promise.all((['baseline', 'candidate'] as const).map(async name => [name, (await measureImportFootprint(entries[name], resolve(entries[name], '../..'))).loadedModuleSourceBytes])));
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
    if (sha.status !== 0) throw Error('could not resolve head');
    const report = { head: sha.stdout.trim(), dirty: spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).stdout.trim() !== '', nodeVersion: process.version, pnpmVersion: spawnSync('pnpm', ['--version'], { encoding: 'utf8' }).stdout.trim(), platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model, tsxVersion: JSON.parse(readFileSync(require.resolve('tsx/package.json'), 'utf8')).version, baseline: { version: manifest.version, integrity: locked[0][1].integrity }, candidate: { version: JSON.parse(readFileSync(resolve('packages/core/package.json'), 'utf8')).version }, footprints, method: 'shared-host provisional; nine rotated fresh processes, identical deck and normalized ESM layouts; tsx is candidate with loader', rows: resultRows, ...summarizeM2(resultRows) };
    writeFileSync(resolve(output), JSON.stringify(report, null, 2) + '\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function main() {
  if (process.argv[2] === '--m2' && process.argv.length === 5) return runM2(process.argv[3], process.argv[4]);
  if (process.argv[2] === '--m2-check' && process.argv.length === 4) {
    const report = JSON.parse(readFileSync(resolve(process.argv[3]), 'utf8'));
    console.log(JSON.stringify(summarizeM2(report.rows), null, 2));
    return;
  }
  const baseline = process.argv[2];
  const output = process.argv[3];
  if (!baseline || !output || process.argv.length !== 4) throw Error('usage: phase-comparison.ts <npm core package root> <output.json>');
  const baselineRoot = resolve(baseline);
  const baselineManifest = JSON.parse(readFileSync(join(baselineRoot, 'package.json'), 'utf8'));
  if (baselineManifest.version !== '0.3.0') throw Error('expected npm baseline 0.3.0');
  const lock = JSON.parse(readFileSync(resolve(baselineRoot, '../../../package-lock.json'), 'utf8'));
  const locked = Object.entries(lock.packages as Record<string, { version?: string; integrity?: string }>).filter(([key, value]) => key.endsWith('node_modules/@spice-ts/core') && value.version === '0.3.0');
  if (locked.length !== 1) throw Error('expected exactly one locked npm core 0.3.0');
  const integrity = locked[0][1].integrity;
  if (typeof integrity !== 'string' || !integrity) throw Error('missing npm package integrity');
  const candidateRoot = resolve('packages/core');
  const candidateManifest = JSON.parse(readFileSync(join(candidateRoot, 'package.json'), 'utf8'));
  const generated = m2Netlist('rc-ladder-tran', 1000);
  const input = Buffer.from(generated.netlist.replace(/\.end\s*$/, `.save v(${generated.probe})\n.end\n`));
  if (hash(input) !== DECK_HASH) throw Error(`release deck hash mismatch: ${hash(input)}`);
  const circuit = { id: 'rc-ladder-tran-1000', localPath: 'rc-ladder-tran-1000.cir', analyses: ['tran'] } as ClassicCircuit;
  const dir = mkdtempSync(join(tmpdir(), 'release-phases-'));
  try {
    const entries = normalizePackages(baselineRoot, candidateRoot, dir);
    const adapter = prepareAdapter(dir);
    const require = createRequire(import.meta.url);
    const loader = require.resolve('tsx');
    const tsxVersion = JSON.parse(readFileSync(require.resolve('tsx/package.json'), 'utf8')).version;
    const samples: Record<string, Array<{ round: number; runtimeMs: number; wallMs: number; phases: Record<string, number>; hash: string }>> = { baseline: [], candidate: [], tsx: [] };
    const executions: Record<string, EngineExecution> = {};
    const hashes: Record<string, string> = {};
    for (let round = 0; round < 9; round++) for (const name of rotatedOrder(round)) {
      const engine = name === 'baseline' ? 'baseline' : 'candidate';
      const receipt = bounded({ input, circuit, engine, coreModule: pathToFileURL(entries[engine]).href, phases: true }, dir, 120000, adapter, name === 'tsx' ? loader : undefined);
      if (receipt.execution.status !== 'success' || !receipt.phases) throw Error(`${name} failed: ${receipt.execution.error ?? 'missing phases'}`);
      const resultHash = hash(JSON.stringify(receipt.execution));
      if (name !== 'baseline') validateResult(receipt.execution, CANDIDATE_HASH);
      if (hashes[name] && hashes[name] !== resultHash) throw Error(`${name} unstable result hash`);
      hashes[name] = resultHash;
      executions[name] = receipt.execution;
      samples[name].push({ round: round + 1, runtimeMs: receipt.runtimeMs, wallMs: receipt.wallMs, phases: { ...receipt.phases }, hash: resultHash });
    }
    const keys = ['importMs', 'parseMs', 'simulateMs', 'mapMs'];
    const metrics = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, {
      runtimeMs: statistics(values.map(x => x.runtimeMs)), wallMs: statistics(values.map(x => x.wallMs)),
      phases: Object.fromEntries(keys.map(k => [k, statistics(values.map(x => x.phases[k]))])),
    }]));
    const footprints = Object.fromEntries(await Promise.all((['baseline', 'candidate'] as const).map(async name => {
      const footprint = await measureImportFootprint(entries[name], resolve(entries[name], '../..'));
      return [name, footprint.loadedModuleSourceBytes];
    })));
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
    if (sha.status !== 0) throw Error('could not resolve head');
    const report = { head: sha.stdout.trim(), dirty: spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).stdout.trim() !== '',
      nodeVersion: process.version, tsxVersion, baseline: { version: baselineManifest.version, integrity }, candidate: { version: candidateManifest.version },
      deckSha256: DECK_HASH, candidateExpectedHash: CANDIDATE_HASH, hashes, footprints,
      method: '9 rotated fresh processes, same release deck and normalized ESM package layout; tsx row is candidate with loader',
      samples, metrics, baselineVsCandidate: summarize(executions.baseline, executions.candidate) };
    writeFileSync(resolve(output), JSON.stringify(report, null, 2) + '\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
