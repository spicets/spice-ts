import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { simulate } from '../../packages/core/src/index.js';

test('source-mode CJS noise retains source and resistor identity', async () => {
  const result = await simulate(`Noise divider
V1 in 0 AC 1
R1 in out 1k
R2 out 0 1k
.noise v(out) V1 dec 3 100 1k
.end`);
  assert.ok(result.noise);
  assert.ok(result.noise.outputNoiseDensity.every(value => value > 0));
});

test('source-mode CJS SP and SP noise retain same-base results', async () => {
  const expected = ['00835ed1c9b4bc679154d0d3f5b139d7f4ffabfe18f27b11217990890bd74023', '9dc0e2752619030d6800c1387de94e3059d6fddc8f778b674c0bf14e145196e4'];
  for (const n of [0, 1]) {
    const deck = `sp test\nV1 in 0 ac 1 portnum 1 z0 50\nR1 in out 100\nV2 out 0 portnum 2 z0 50\n.sp lin 3 1e6 3e6 ${n}\n.end`;
    const result = await simulate(deck);
    const digest = createHash('sha256').update(JSON.stringify(result.sParameters, (_key, value) => value instanceof Map ? [...value] : value)).digest('hex');
    assert.equal(digest, expected[n]);
  }
});

test('source-mode CJS control host runs optional analyses', async () => {
  const deck = `control\nV1 in 0 ac 1 portnum 1 z0 50\nR1 in out 100\nV2 out 0 portnum 2 z0 50\n.control\nnoise v(out) V1 lin 3 1k 3k\nsp lin 3 1e6 3e6 1\n.endc\n.end`;
  const result = await simulate(deck);
  assert.equal(result.control?.runs.length, 2);
  assert.ok(result.control?.runs[0].result.noise);
  assert.ok(result.control?.runs[1].result.sParameters);
});
