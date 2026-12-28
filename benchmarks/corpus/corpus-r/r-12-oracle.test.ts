import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runFixture } from '../corpus-f/outcomes.js';
import { stageSeedPolicy } from '../corpus-f/seed-policy.js';
import { decodeExecution } from './oracle/packed-oracle.js';

const ROOT = 'benchmarks/corpus/corpus-r';
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

test('r-12-oracle.test.ts: seeded r-12 matches its pinned ngspice-47 oracle offline', async () => {
  const manifest = JSON.parse(await readFile(`${ROOT}/manifest.json`, 'utf8'));
  const circuit = manifest.circuits.find((entry: { id: string }) => entry.id === 'r-12');
  assert.ok(circuit);
  const oracle = JSON.parse(await readFile(`${ROOT}/oracle/r-12.seed1.ngspice-47.json`, 'utf8'));
  assert.equal(oracle.ngspiceVersion, 'ngspice-47');
  assert.equal(hash(stageSeedPolicy(await readFile(circuit.localPath))), oracle.executionSha256);
  assert.equal(hash(JSON.stringify(oracle.execution)), oracle.vectorSha256);
  const result = await runFixture(circuit, async input => {
    assert.equal(hash(input), oracle.executionSha256);
    return { status: 'success', execution: decodeExecution(oracle.execution) };
  }, { fineReference: false, stageInput: stageSeedPolicy });
  assert.equal(result.executionSha256, oracle.executionSha256);
  assert.ok(result.comparedSignals > 0);
  assert.equal(result.outcome, 'matched', JSON.stringify(result));
});
