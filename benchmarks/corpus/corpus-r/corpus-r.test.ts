import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { checkSampleReceipt, renderMarkdown, sampledRow } from './parity.js';
import { runNgspicePacked, runBoundedSimulatePacked } from '../corpus-f/outcomes.js';
import { reduceRow } from '../corpus-j/parity.js';
import { sampleParameters } from './oracle/sampled-parameters.js';
import { PATHS } from './ingest.js';
import { outcomeDigest } from '../corpus-f/outcomes.js';
import { stageSeedPolicy } from '../corpus-f/seed-policy.js';

const ROOT = 'benchmarks/corpus/corpus-r';
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
interface Circuit {
  id: string; source: string; revision: string; localPath: string; sourcePath: string;
  sha256: string; upstreamSha256: string; bytes: number; licence: string;
  adaptation: 'none'; upstreamPath: string; analyses: string[];
}
interface Source { key: string; revision: string; license: string; licensePath: string; licenseSha256: string; licenseTextPath: string; licenseTextSha256: string }
const manifest = () => readFile(`${ROOT}/manifest.json`, 'utf8').then(JSON.parse) as Promise<{ sources: Source[]; circuits: Circuit[] }>;

test('corpus-r pins 13 novel GPL decks and retains licences and reconstructible upstream hashes', async () => {
  const m = await manifest();
  assert.equal(m.circuits.length, 13);
  assert.equal(new Set(m.circuits.map(c => c.sha256)).size, 13);
  assert.equal(m.sources.length, 1);
  assert.deepEqual(m.circuits.map(c => c.upstreamPath), [...PATHS]);
  assert.deepEqual(['dc', 'tran', 'noise'].map(a => m.circuits.filter(c => c.analyses.includes(a)).length), [5, 7, 1]);
  for (const source of m.sources) {
    assert.match(source.revision, /^[a-f0-9]{40}$/);
    assert.equal(source.license, 'GPL-3.0-or-later');
    assert.equal(hash(await readFile(source.licensePath)), source.licenseSha256);
    assert.equal(hash(await readFile(source.licenseTextPath)), source.licenseTextSha256);
    assert.match(await readFile(source.licensePath, 'utf8'), /either version 3 of the License/);
  }
  for (const c of m.circuits) {
    const bytes = await readFile(c.localPath);
    const sources = await readFile(`${ROOT}/SOURCES.md`, 'utf8');
    assert.ok(sources.includes(c.sha256));
    assert.ok(sources.includes(c.upstreamSha256));
    assert.equal(hash(bytes), c.sha256);
    assert.equal(bytes.length, c.bytes);
    assert.equal(c.licence, 'GPL-3.0-or-later');
    assert.equal(c.revision, m.sources.find(s => s.key === c.source)?.revision);
    assert.equal(c.adaptation, 'none');
    assert.equal(hash(bytes), c.upstreamSha256);
  }
});

test('corpus-r receipt covers every fixture with unchanged comparison policy and explicit losses', async () => {
  const m = await manifest();
  const bytes = await readFile(`${ROOT}/manifest.json`);
  const r = JSON.parse(await readFile(`${ROOT}/outcomes.json`, 'utf8'));
  assert.equal(r.manifestSha256, hash(bytes));
  assert.equal(r.tools.ngspice, 'ngspice-47');
  assert.equal(r.policy.perCircuitToleranceTuning, false);
  assert.equal(r.policy.matchThreshold, 0.01);
  assert.equal(r.outcomeSha256, outcomeDigest(r));
  assert.deepEqual(r.fixtures.map((f: { id: string }) => f.id), m.circuits.map(c => c.id));
  const counts: Record<string, number> = {};
  for (const [i, f] of r.fixtures.entries()) {
    assert.equal(f.sha256, m.circuits[i].sha256);
    assert.equal(f.executionSha256, hash(stageSeedPolicy(await readFile(m.circuits[i].localPath))));
    assert.ok(r.environment.perFixtureRuntimeMs[f.id].ngspice >= 0);
    assert.ok(r.environment.perFixtureRuntimeMs[f.id].spiceTs >= 0);
    if (f.outcome === 'matched') assert.ok(f.comparisons.length > 0);
    counts[f.outcome] = (counts[f.outcome] ?? 0) + 1;
    if (f.ngspice.status === 'success' && f.outcome !== 'matched') {
      assert.match(r.gapLinks[f.id] ?? '', /^https:\/\/github.com\/spicets\/spice-ts\/issues\/\d+$/);
    }
  }
  for (const [key, count] of Object.entries(r.totals.outcomes)) assert.equal(count, counts[key] ?? 0);
  const classified: Record<string, number> = {};
  for (const f of r.fixtures) {
    const key = f.spiceTs.status === 'unsupported' ? 'unsupported' : f.spiceTs.status === 'failed' ? 'failed' : f.outcome;
    classified[key] = (classified[key] ?? 0) + 1;
  }
  assert.deepEqual(r.classCounts, classified);
  for (const f of r.fixtures) {
    if (f.comparisons.some((c: { analysis: string }) => c.analysis === 'tran')) {
      assert.ok(f.fineReference);
      assert.ok(['compared', 'unavailable'].includes(f.fineReference.status));
      if (f.fineReference.status === 'unavailable') assert.ok(f.fineReference.reason);
    }
  }
});

test('corpus-r has no URL or content duplicates in earlier manifests', async () => {
  const m = await manifest();
  const urls = new Set<string>();
  const hashes = new Set<string>();
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory() && path !== ROOT) await visit(path);
      else if (entry.name === 'manifest.json') {
        const old = JSON.parse(await readFile(path, 'utf8'));
        for (const c of old.circuits ?? []) {
          if (c.sourceUrl) urls.add(c.sourceUrl.replace(/\/blob\/[a-f0-9]{40}\//, '/blob/REV/'));
          for (const key of ['sha256', 'upstreamSha256']) if (c[key]) hashes.add(c[key]);
          if (c.localPath) {
            const bytes = await readFile(c.localPath);
            hashes.add(hash(bytes));
            hashes.add(hash(bytes.toString().replace(/\r?\n$/, '')));
          }
        }
      }
    }
  }
  await visit('benchmarks/corpus');
  for (const c of m.circuits) {
    const full = c as Circuit & { sourceUrl: string };
    assert.ok(!urls.has(full.sourceUrl.replace(/\/blob\/[a-f0-9]{40}\//, '/blob/REV/')), c.id);
    assert.ok(!hashes.has(c.sha256), c.id);
    assert.ok(!hashes.has(hash((await readFile(c.localPath, 'utf8')).replace(/\r?\n$/, ''))), c.id);
  }
});

test('statistical fixtures report verified samples or explicit unsupported errors', async () => {
  const manifest = JSON.parse(await readFile(`${ROOT}/manifest.json`, 'utf8'));
  const receipt = JSON.parse(await readFile(`${ROOT}/outcomes.json`, 'utf8'));
  const markdown = await readFile(`${ROOT}/README.md`, 'utf8');
  for (const circuit of manifest.circuits) {
    const bytes = await readFile(circuit.localPath, 'utf8');
    if (!/\b(?:agauss|gauss|aunif|unif|limit)\s*\(/i.test(bytes)) continue;
    const row = receipt.fixtures.find((f: { id: string }) => f.id === circuit.id);
    assert.ok(row.sampledParameters, `${circuit.id}: missing sampled parameters`);
    if (row.ngspice.status === 'success' && row.spiceTs.status === 'success') {
      assert.equal(row.sampledParameters.status, 'verified');
      assert.equal(row.sampledParameters.equal, true);
      assert.ok(markdown.includes(`${circuit.id}: sampled inputs verified equal`));
    } else {
      assert.equal(row.sampledParameters.status, 'unsupported');
      assert.ok(row.sampledParameters.ngspiceError);
      assert.ok(row.sampledParameters.spiceTsError);
      assert.equal(row.sampledParameters.equal, undefined);
      assert.ok(markdown.includes(`${circuit.id}: sampled-input equality is NOT established`));
    }
  }
});

test('verified samples remain in the receipt when the full ngspice analysis fails', async () => {
  const m = JSON.parse(await readFile(`${ROOT}/manifest.json`, 'utf8'));
  const circuit = m.circuits.find((c: { id: string }) => c.id === 'r-12');
  const original = stageSeedPolicy(await readFile(circuit.localPath)).toString();
  const changed = original.replace(/^(\.tran[^\n]*)$/im, '$1\n.save v(no_such_node)');
  assert.notEqual(changed, original);
  const input = Buffer.from(changed);
  const ng = await runNgspicePacked(input, circuit);
  const spice = await runBoundedSimulatePacked(input, { ...circuit, category: 'corpus-r', ngspice: { expectedStatus: 'pass' }, spiceTs: { expectedStatus: 'pass' } });
  const detailed = reduceRow(circuit, ng, spice);
  assert.equal(detailed.ngspice.status, 'failed');
  assert.match(detailed.ngspice.firstErrorLine ?? '', /no data saved for Transient analysis/i);
  assert.equal(detailed.spiceTs.status, 'success');
  const row = sampledRow(circuit.id, detailed, input);
  const oracle = JSON.parse(await readFile(`${ROOT}/oracle/r-12.seed1.ngspice-47.json`, 'utf8'));
  assert.deepEqual(row.sampledParameters, oracle.sampledParameters);
  checkSampleReceipt(circuit.id, oracle.sampledParameters, row.sampledParameters);
  const receipt = JSON.parse(await readFile(`${ROOT}/outcomes.json`, 'utf8'));
  receipt.fixtures = [row];
  const markdown = renderMarkdown(receipt);
  assert.ok(markdown.includes('| r-12 |'));
  assert.ok(markdown.includes('| failed | success |'));
  assert.ok(markdown.includes('r-12: sampled inputs verified equal'));
});

test('measured unsupported samples preserve pinned errors and accept an unchanged receipt', async () => {
  const m = JSON.parse(await readFile(`${ROOT}/manifest.json`, 'utf8'));
  const circuit = m.circuits.find((c: { id: string }) => c.id === 'r-13');
  const measured = sampleParameters(stageSeedPolicy(await readFile(circuit.localPath)));
  assert.deepEqual(measured, {
    status: 'unsupported',
    ngspiceError: 'Undefined parameter [v]',
    spiceTsError: "ParseError: Parse error at line 23: Unknown function 'v'\n  + outputs={v(vout)+1.0}",
  });
  const receipt = JSON.parse(await readFile(`${ROOT}/outcomes.json`, 'utf8'));
  checkSampleReceipt(circuit.id, receipt.fixtures.find((f: { id: string }) => f.id === circuit.id).sampledParameters, measured);
});

test('rejects unsupported samples falsely marked verified', () => {
  const measured = { status: 'unsupported', ngspiceError: 'ngspice failed', spiceTsError: 'spice-ts failed' } as const;
  assert.throws(() => checkSampleReceipt('fixture', { status: 'verified', equal: true }, measured), /sampled parameter receipt drift/);
});

test('rejects missing, unknown, and divergent sampled parameter receipts', () => {
  const measured = { status: 'verified', values: { '@m1[l]': { ngspice: 1, spiceTs: 1 } }, maxRelDelta: 0, equal: true } as const;
  for (const recorded of [undefined, { status: 'unknown' }, { ...measured, values: {} },
    { ...measured, values: { '@m1[l]': { ngspice: 1, spiceTs: 2 } } }, { ...measured, equal: false }]) {
    assert.throws(() => checkSampleReceipt('fixture', recorded, measured), /sampled parameter receipt drift/);
  }
});

test('all random function spellings trigger the same mapping rule', () => {
  for (const name of ['agauss', 'gauss', 'aunif', 'unif', 'limit']) {
    assert.throws(() => sampleParameters(Buffer.from(`title\n.param x=${name}(1,2,3)\n.end\n`)), /random expression cannot be mapped/);
  }
});

test('corpus-r renders every fixture and fine-reference section reproducibly', async () => {
  const receipt = JSON.parse(await readFile(`${ROOT}/outcomes.json`, 'utf8'));
  const markdown = renderMarkdown(receipt);
  assert.equal(markdown, await readFile(`${ROOT}/README.md`, 'utf8'));
  for (const f of receipt.fixtures) assert.ok(markdown.includes(`| ${f.id} |`));
  assert.ok(!markdown.includes('undefined'));
});
