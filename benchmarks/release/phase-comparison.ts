#!/usr/bin/env tsx
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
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

async function main() {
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
