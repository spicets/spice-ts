import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReport } from './attribution-report.mjs';

const phases = ['importMs', 'parsePrecheckMs', 'simulateInclusiveMs', 'resultMappingMs', 'childWallMs'];
const counters = { acceptedSteps: 1, rejectedSteps: null, newtonIterations: 2, nrRetries: null, lteRetries: null };
const profile = { nodes: [{ id: 1, callFrame: { functionName: 'f', url: 'built.js', lineNumber: 1, columnNumber: 2 } }], samples: [1], timeDeltas: [10] };
function fixture() {
  const evidence = { schemaVersion: 1, options: { baseline: '/baseline', candidate: '/candidate', sizes: [10,100,1000], rounds: 2 }, sizes: {}, profiles: [] };
  for (const nodes of evidence.options.sizes) {
    evidence.sizes[nodes] = {};
    for (const engine of ['baseline','candidate']) {
      const modulePath = evidence.options[engine], coreVersion = engine === 'baseline' ? '0.3.0' : '0.5.0';
      const samples = [1,2].map(round => ({ round, modulePath, nodes, coreVersion, nodeVersion: process.version, vectorHash: 'a'.repeat(64), pointCount: 2, counters: { ...counters }, ...Object.fromEntries(phases.map(p => [p, engine === 'baseline' ? round : 2 * round])) }));
      evidence.sizes[nodes][engine] = { modulePath, coreVersion, nodeVersion: process.version, vectorHash: 'a'.repeat(64), pointCount: 2, samples };
      for (const round of [1,2]) evidence.profiles.push({ engine, size: nodes, round, modulePath, nodeVersion: process.version, path: `/${engine}-${nodes}-${round}` });
    }
  }
  return evidence;
}
test('aggregates all paired samples, counters and raw frame self time', () => {
  const r = createReport(fixture(), () => profile);
  assert.equal(r.sizes['10'].phases.importMs.baseline.median, 1.5);
  assert.equal(r.sizes['10'].phases.importMs.deltaMs, 1.5);
  assert.equal(r.sizes['10'].engines.baseline.samples.length, 2);
  assert.equal(r.sizes['10'].engines.baseline.samples[0].counters.rejectedSteps, null);
  assert.equal(r.sizes['10'].engines.candidate.profile.top15[0].selfTimeMicroseconds, 20);
  assert.equal(r.sizes['10'].engines.candidate.profile.sourceMapping, 'unavailable');
});
test('rejects identity and completeness errors', () => {
  for (const corrupt of [
    e => e.options.sizes.pop(), e => e.sizes[10].baseline.samples.pop(),
    e => e.sizes[10].baseline.samples[1].round = 1,
    e => e.sizes[10].baseline.samples[0].coreVersion = 'wrong',
    e => e.sizes[10].candidate.samples[0].modulePath = '/wrong',
    e => e.sizes[10].candidate.samples[0].counters.acceptedSteps = -1,
    e => e.sizes[100].baseline.coreVersion = '0.4.0',
    e => e.sizes[10].candidate.samples[0].nodeVersion = 'wrong',
    e => e.sizes[10].candidate.samples[0].nodes = 100,
    e => e.profiles.pop(), e => e.profiles[0].round = 99,
    e => e.profiles[0].modulePath = '/wrong', e => e.profiles[0].nodeVersion = 'wrong',
    e => e.profiles[0].path = e.profiles[1].path,
  ]) { const e = fixture(); corrupt(e); assert.throws(() => createReport(e, () => profile)); }
});
test('reports negative and zero deltas without inventing losses', () => {
  const e = fixture();
  for (const n of e.options.sizes) for (const s of e.sizes[n].candidate.samples) for (const p of phases) s[p] = 0;
  const r = createReport(e, () => profile);
  assert.equal(r.sizes[10].phases.importMs.deltaMs, -1.5);
  assert.equal(r.sizes[10].largestPositivePhaseDelta, null);
  for (const n of e.options.sizes) for (const engine of ['baseline','candidate']) for (const s of e.sizes[n][engine].samples) for (const p of phases) s[p] = 0;
  const zero = createReport(e, () => profile);
  assert.equal(zero.sizes[10].phases.childWallMs.deltaMs, 0);
  assert.equal(zero.sizes[10].largestPositivePhaseDelta, null);
});
test('rejects missing and malformed profile content', () => {
  assert.throws(() => createReport(fixture(), () => { throw Error('missing profile'); }), /missing profile/);
  assert.throws(() => createReport(fixture(), () => ({ nodes: [], samples: [1], timeDeltas: [1] })), /unknown sample/);
});
