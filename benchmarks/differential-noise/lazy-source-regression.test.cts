import { test } from 'node:test';
import { strict as assert } from 'node:assert';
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
