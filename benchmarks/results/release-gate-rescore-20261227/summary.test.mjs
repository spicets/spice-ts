import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { summarize } from './summary.mjs';

const rows = Array.from({ length: 100 }, (_, i) => ({
  name: `fixture-${i}`, candidate: { status: i === 99 ? 'failed' : 'success', matched: i !== 99 },
}));
const gaps = [{ name: 'fixture-99', issue: 1, state: 'OPEN' }];

test('reconciles all 100 results and rejects invalid gap maps', () => {
  assert.deepEqual(summarize(rows, gaps), { matched: 99, mismatch: 0, unsupported: 0, failed: 1, total: 100 });
  assert.throws(() => summarize(rows.slice(1), gaps));
  assert.throws(() => summarize([...rows.slice(0, 99), rows[0]], gaps));
  assert.throws(() => summarize(rows, []));
  assert.throws(() => summarize(rows, [...gaps, gaps[0]]));
  assert.throws(() => summarize(rows, [{ ...gaps[0], state: 'CLOSED' }]));
  assert.throws(() => summarize(rows, [{ name: 'fixture-0', issue: 1, state: 'OPEN' }]));
  const mixed = rows.map(row => ({ ...row, candidate: { ...row.candidate } }));
  mixed[0].candidate = { status: 'success', matched: false };
  mixed[1].candidate = { status: 'unsupported', matched: false };
  assert.deepEqual(summarize(mixed, [
    ...gaps,
    { name: 'fixture-0', issue: 2, state: 'OPEN' },
    { name: 'fixture-1', issue: 3, state: 'OPEN' },
  ]), { matched: 97, mismatch: 1, unsupported: 1, failed: 1, total: 100 });
  mixed[1].candidate.matched = true;
  assert.throws(() => summarize(mixed, gaps));
});

test('the recorded release report reconciles with the frozen manifests', () => {
  const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
  const report = read('./report.json');
  const summary = read('./summary.json');
  const actual = summarize(report.rows, summary.gaps);
  assert.deepEqual(actual, summary.counts);
  assert.equal(report.environment.sha, '2b574b0417b54d4b152e246287d7b00f039e605e');
  assert.equal(report.environment.baseline, '0.4.0');
  assert.equal(report.environment.rounds, 1);
  assert.match(report.environment.ngspice, /ngspice-47\b/);
  assert.match(report.environment.node, /^v22\.23\.4$/);
  for (const row of report.rows) {
    assert.ok(['success', 'unsupported', 'failed'].includes(row.ngspice.status));
    for (const engine of [row.baseline, row.candidate]) {
      assert.ok(['success', 'unsupported', 'failed'].includes(engine.status));
      assert.equal(typeof engine.matched, 'boolean');
      if (engine.matched) {
        assert.equal(engine.status, 'success');
        assert.equal(row.ngspice.status, 'success');
      }
    }
  }
  const fixtures = ['ngspice', 'classic', 'xyce', 'corpus-d', 'corpus-e'].flatMap(corpus => {
    const manifest = read(`../../corpus/${corpus}/manifest.json`);
    assert.equal(manifest.circuits.length, 20);
    return manifest.circuits.map(circuit => ({ ...circuit, name: `${corpus}/${circuit.id}` }));
  });
  assert.deepEqual(report.rows.map(row => row.name).sort(), fixtures.map(fixture => fixture.name).sort());
  const hashes = new Map(report.rows.map(row => [row.name, row.sha256]));
  for (const fixture of fixtures) {
    const bytes = readFileSync(new URL(`../../../${fixture.localPath}`, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.sha256);
    assert.equal(hashes.get(fixture.name), fixture.sha256);
  }
});
