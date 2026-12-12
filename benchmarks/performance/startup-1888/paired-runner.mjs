#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const worker = resolve(dirname(fileURLToPath(import.meta.url)), 'worker.mjs');
const phases = ['importMs', 'parsePrecheckMs', 'simulateInclusiveMs', 'resultMappingMs', 'childWallMs'];
const counters = ['acceptedSteps', 'rejectedSteps', 'newtonIterations', 'nrRetries', 'lteRetries'];

// Pinned pre-optimisation records in core's rc-ladder-startup-1888.test.ts.
const hashes = {
  10: 'e4143b8bbae4f3cee1d29a0685dd1647c6ddfdb978235e338f4e018f447aa496',
  100: 'e6ebb9ce1ad39bef02b24c2240c681c469d143eaa52a8e5b6d1cbc8bf55cca67',
  1000: '11164c811f40dc95aa1e01a75186e3fef65d2461032534564fa86d100d4320c9',
};
const pinnedCounters = [119, 0, 238, 0, 0];

export function validateOracle(sample, nodes) {
  if (!Object.hasOwn(hashes, nodes) || sample.nodes !== nodes) throw Error(`oracle: invalid size ${nodes}`);
  if (sample.vectorHash !== hashes[nodes]) throw Error(`oracle: vector hash mismatch for ${nodes}: expected ${hashes[nodes]}, observed ${sample.vectorHash}`);
  if (sample.pointCount !== 120) throw Error(`oracle: point count mismatch for ${nodes}: expected 120, observed ${sample.pointCount}`);
  for (const [index, key] of counters.entries()) {
    if (sample.counters?.[key] !== pinnedCounters[index]) throw Error(`oracle: ${key} mismatch for ${nodes}: expected ${pinnedCounters[index]}, observed ${sample.counters?.[key]}`);
  }
}

// Linear interpolation at index (n - 1) * p, including both endpoints.
export function statistics(values) {
  if (!values.length || values.some(x => !Number.isFinite(x) || x < 0)) throw Error('invalid statistics input');
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = p => { const i = (sorted.length - 1) * p; const lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); };
  const q1 = quantile(0.25), q3 = quantile(0.75);
  return { median: quantile(0.5), q1, q3, iqr: q3 - q1 };
}

export function validateSample(json, path, nodes) {
  const x = JSON.parse(json);
  if (!x || typeof x !== 'object' || x.modulePath !== path || x.nodes !== nodes || typeof x.coreVersion !== 'string' || !x.coreVersion || x.nodeVersion !== process.version) throw Error('invalid worker identity');
  if (typeof x.vectorHash !== 'string' || !/^[0-9a-f]{64}$/.test(x.vectorHash) || !Number.isSafeInteger(x.pointCount) || x.pointCount <= 0) throw Error('invalid worker vectors');
  for (const key of phases.slice(0, -1)) if (typeof x[key] !== 'number' || !Number.isFinite(x[key]) || x[key] < 0) throw Error(`invalid ${key}`);
  if (!x.counters || typeof x.counters !== 'object') throw Error('invalid counters');
  for (const key of counters) if (x.counters[key] !== null && (!Number.isSafeInteger(x.counters[key]) || x.counters[key] < 0)) throw Error(`invalid counter ${key}`);
  return x;
}

function sample(path, nodes) {
  const start = performance.now();
  const child = spawnSync(process.execPath, [worker, path, String(nodes)], { encoding: 'utf8', maxBuffer: 1024 * 1024 });
  const childWallMs = performance.now() - start;
  if (child.error || child.status !== 0) throw Error(`worker failed (${child.status}): ${child.error?.message ?? child.stderr}`);
  return { ...validateSample(child.stdout, path, nodes), childWallMs };
}

function summarize(samples) {
  const first = samples[0];
  for (const x of samples) {
    if (x.modulePath !== first.modulePath || x.coreVersion !== first.coreVersion || x.nodeVersion !== first.nodeVersion || x.vectorHash !== first.vectorHash || x.pointCount !== first.pointCount) throw Error('inconsistent within-engine identity or vectors');
  }
  return { modulePath: first.modulePath, coreVersion: first.coreVersion, nodeVersion: first.nodeVersion, vectorHash: first.vectorHash, pointCount: first.pointCount, samples,
    metrics: Object.fromEntries(phases.map(key => [key, statistics(samples.map(x => x[key]))])) };
}

function argumentsFrom(args) {
  const opts = {};
  if (args.length % 2) throw Error('flags require values');
  for (let i = 0; i < args.length; i += 2) {
    if (!['--baseline', '--candidate', '--sizes', '--rounds', '--output', '--oracle'].includes(args[i]) || !args[i + 1]) throw Error('invalid flag');
    opts[args[i]] = args[i + 1];
  }
  if (['--baseline', '--candidate', '--sizes', '--rounds', '--output'].some(k => !opts[k])) throw Error('required flags: --baseline --candidate --sizes --rounds --output');
  if (opts['--oracle'] && opts['--oracle'] !== 'pinned') throw Error('invalid oracle: expected pinned');
  const sizes = opts['--sizes'].split(',');
  if (sizes.some(x => !['10', '100', '1000'].includes(x)) || new Set(sizes).size !== sizes.length) throw Error('sizes must be distinct values from 10,100,1000');
  if (!/^[1-9]\d*$/.test(opts['--rounds'])) throw Error('rounds must be a positive integer');
  const rounds = Number(opts['--rounds']);
  if (!Number.isSafeInteger(rounds)) throw Error('invalid rounds');
  const baseline = resolve(opts['--baseline']), candidate = resolve(opts['--candidate']), output = resolve(opts['--output']);
  if (output === baseline || output === candidate || output === worker) throw Error('output must not overwrite an input');
  return { baseline, candidate, sizes: sizes.map(Number), rounds, output, ...(opts['--oracle'] ? { oracle: opts['--oracle'] } : {}) };
}

export function main(args, takeSample = sample) {
  const options = argumentsFrom(args);
  const report = { schemaVersion: 1, method: { ordering: 'alternating per round', quantiles: 'linear interpolation at (n-1)*p', parsePrecheckMs: 'extra explicit parse precheck, not internal parse', simulateInclusiveMs: 'inclusive simulate call, not transient stepping', childWallMs: 'parent-observed process wall time' }, options, sizes: {} };
  for (const nodes of options.sizes) {
    const samples = { baseline: [], candidate: [] };
    for (let round = 0; round < options.rounds; round++) {
      for (const name of round % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
        const result = takeSample(options[name], nodes);
        if (name === 'candidate' && options.oracle === 'pinned') validateOracle(result, nodes);
        samples[name].push({ round: round + 1, ...result });
      }
    }
    const baseline = summarize(samples.baseline), candidate = summarize(samples.candidate);
    report.sizes[nodes] = { baseline, candidate, comparison: { pointCountEqual: baseline.pointCount === candidate.pointCount, vectorHashEqual: baseline.vectorHash === candidate.vectorHash,
      medianDifferenceMs: Object.fromEntries(phases.map(k => [k, candidate.metrics[k].median - baseline.metrics[k].median])) } };
  }
  const temporary = `${options.output}.${process.pid}.tmp`;
  try { writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' }); renameSync(temporary, options.output); }
  finally { try { unlinkSync(temporary); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.stack ?? String(error)); process.exitCode = 1; }
}
