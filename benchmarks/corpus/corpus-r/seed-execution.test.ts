import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runFixture, runNgspicePacked, runBoundedSimulatePacked } from '../corpus-f/outcomes.js';
import { stageSeedPolicy } from '../corpus-f/seed-policy.js';
import { fineReferenceDeck } from '../../fine-reference.js';
import { checkSampleReceipt, renderMarkdown, sampledRow } from './parity.js';
import { reduceRow } from '../corpus-j/parity.js';
import { sampleParameters } from './oracle/sampled-parameters.js';

const ROOT = 'benchmarks/corpus/corpus-r';

test('both engines receive staged bytes and the default remains unchanged', async () => {
  const manifest = JSON.parse(await readFile('benchmarks/corpus/corpus-r/manifest.json', 'utf8'));
  const circuit = manifest.circuits.find((item: { id: string }) => item.id === 'r-12');
  const original = await readFile(circuit.localPath);
  for (const staged of [false, true]) {
    let ngInput: Buffer | undefined;
    let tsInput: Buffer | undefined;
    const result = await runFixture(circuit, async (input, c, select) => {
      ngInput = Buffer.from(input);
      return runNgspicePacked(input, c, select);
    }, { fineReference: false, ...(staged ? { stageInput: stageSeedPolicy } : {}), simulate: async (input, c) => {
      tsInput = Buffer.from(input);
      return runBoundedSimulatePacked(input, c);
    } });
    const expected = staged ? stageSeedPolicy(original) : original;
    assert.deepEqual(ngInput, expected);
    assert.deepEqual(tsInput, expected);
    assert.equal(result.executionSha256, staged ? createHash('sha256').update(expected).digest('hex') : undefined);
    assert.deepEqual(await readFile(circuit.localPath), original);
    if (staged) {
      const fine = fineReferenceDeck(expected.toString());
      assert.equal(fine.status, 'ready');
      if (fine.status === 'ready') assert.match(fine.deck, /^this circuit[^\n]*\n\.options seed=1\n/);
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
  const row = sampledRow(detailed, input);
  const oracle = JSON.parse(await readFile(`${ROOT}/oracle/r-12.seed1.ngspice-47.json`, 'utf8'));
  assert.deepEqual(row.sampledParameters, {
    status: 'verified',
    values: {
      '@mp1[l]': { ngspice: 4.776785815101985e-6, spiceTs: 4.776785815101985e-6 },
      '@mp1[w]': { ngspice: 0.00027, spiceTs: 0.00027 },
    },
    maxRelDelta: 0,
    equal: true,
  });
  assert.deepEqual(row.sampledParameters, oracle.sampledParameters);
  assert.deepEqual(JSON.parse(JSON.stringify(row)).sampledParameters, oracle.sampledParameters);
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
