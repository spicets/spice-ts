#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statistics } from './paired-runner.mjs';
import { summarizeProfiles } from './profile-summary.mjs';

const phases = ['importMs', 'parsePrecheckMs', 'simulateInclusiveMs', 'resultMappingMs', 'childWallMs'];
const counters = ['acceptedSteps', 'rejectedSteps', 'newtonIterations', 'nrRetries', 'lteRetries'];
const engines = ['baseline', 'candidate'];
const fail = message => { throw Error(message); };

// The manifest is the runner's profiles array, not metadata inferred from a CPU profile.
export function createReport(evidence, loadProfile) {
  const o = evidence?.options;
  if (evidence?.schemaVersion !== 1 || !o || JSON.stringify(o.sizes) !== '[10,100,1000]' || !Number.isSafeInteger(o.rounds) || o.rounds < 1 || !Array.isArray(evidence.profiles) || evidence.profiles.length !== o.rounds * 6) fail('invalid evidence sizes, rounds or profiles');
  if (Object.keys(evidence.sizes ?? {}).sort().join(',') !== '10,100,1000') fail('invalid size entries');
  if (typeof o.baseline !== 'string' || typeof o.candidate !== 'string' || o.baseline === o.candidate) fail('invalid entries');
  const used = new Set(), paths = new Set(), report = { schemaVersion: 1, method: { delta: 'candidate minus baseline median, milliseconds', quantiles: 'linear interpolation at (n-1)*p', interpretation: 'Measured phase differences are not causal attribution. simulateInclusiveMs overlaps internal work; do not sum overlapping phases.', sourceMapping: 'unavailable; raw V8 call frame identity, zero-based line and column', profiling: 'CPU profiling adds overhead' }, options: o, sizes: {} };
  let nodeVersion;
  const versions = {};
  for (const nodes of o.sizes) {
    const result = { engines: {}, phases: {} };
    for (const engine of engines) {
      const group = evidence.sizes[nodes]?.[engine];
      if (!group || group.modulePath !== o[engine] || typeof group.coreVersion !== 'string' || !group.coreVersion || typeof group.nodeVersion !== 'string' || !group.nodeVersion || !Array.isArray(group.samples) || group.samples.length !== o.rounds) fail('invalid engine identity or rounds');
      if (engine === 'baseline' && group.coreVersion !== '0.3.0') fail('baseline must be 0.3.0');
      if (nodeVersion && nodeVersion !== group.nodeVersion) fail('node version mismatch');
      nodeVersion = group.nodeVersion;
      if (versions[engine] && versions[engine] !== group.coreVersion) fail('core version mismatch');
      versions[engine] = group.coreVersion;
      const profiles = [], references = [];
      for (let i = 0; i < o.rounds; i++) {
        const s = group.samples[i];
        if (!s || s.round !== i + 1 || s.nodes !== nodes || s.modulePath !== group.modulePath || s.coreVersion !== group.coreVersion || s.nodeVersion !== group.nodeVersion || s.pointCount !== group.pointCount || s.vectorHash !== group.vectorHash || !Number.isSafeInteger(s.pointCount) || s.pointCount < 1 || !/^[0-9a-f]{64}$/.test(s.vectorHash)) fail('invalid sample identity or round');
        for (const phase of phases) if (typeof s[phase] !== 'number' || !Number.isFinite(s[phase]) || s[phase] < 0) fail(`invalid phase ${phase}`);
        for (const key of counters) if (!s.counters || !(s.counters[key] === null || (Number.isSafeInteger(s.counters[key]) && s.counters[key] >= 0))) fail(`invalid counter ${key}`);
        const index = evidence.profiles.findIndex(p => p.engine === engine && p.size === nodes && p.round === s.round);
        const p = evidence.profiles[index];
        if (index < 0 || used.has(index) || p.modulePath !== s.modulePath || p.nodeVersion !== s.nodeVersion || typeof p.path !== 'string' || !p.path || paths.has(p.path)) fail('missing or mismatched profile');
        used.add(index); paths.add(p.path); references.push(p); profiles.push(loadProfile(p.path));
      }
      const summary = summarizeProfiles(profiles);
      result.engines[engine] = { modulePath: group.modulePath, coreVersion: group.coreVersion, nodeVersion: group.nodeVersion, vectorHash: group.vectorHash, pointCount: group.pointCount, samples: group.samples, profiles: references, profile: { sourceMapping: summary.sourceMapping, mappingCoverage: 'unavailable', totalSampledMicroseconds: summary.totalSampledMicroseconds, sampleCount: summary.sampleCount, top15: summary.top15 } };
    }
    for (const p of phases) {
      const baseline = statistics(result.engines.baseline.samples.map(s => s[p]));
      const candidate = statistics(result.engines.candidate.samples.map(s => s[p]));
      result.phases[p] = { baseline, candidate, deltaMs: candidate.median - baseline.median };
    }
    const losses = phases.map(phase => ({ phase, deltaMs: result.phases[phase].deltaMs })).filter(x => x.deltaMs > 0).sort((a,b) => b.deltaMs - a.deltaMs);
    result.largestPositivePhaseDelta = losses[0] ?? null;
    report.sizes[nodes] = result;
  }
  if (used.size !== evidence.profiles.length) fail('unmatched profile');
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) fail('usage: node attribution-report.mjs PAIRED_JSON OUTPUT_JSON');
    const input = resolve(process.argv[2]), output = resolve(process.argv[3]);
    if (input === output) fail('output must differ from input');
    const evidence = JSON.parse(readFileSync(input, 'utf8'));
    const report = createReport(evidence, path => JSON.parse(readFileSync(path, 'utf8')));
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  } catch (error) { console.error(`attribution-report: ${error.message}`); process.exitCode = 1; }
}
