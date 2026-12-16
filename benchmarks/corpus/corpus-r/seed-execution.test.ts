import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runFixture, runNgspicePacked, runBoundedSimulatePacked } from '../corpus-f/outcomes.js';
import { stageSeedPolicy } from '../corpus-f/seed-policy.js';
import { fineReferenceDeck } from '../../fine-reference.js';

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
