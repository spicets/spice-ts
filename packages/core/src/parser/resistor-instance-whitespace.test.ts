import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (suffix: string, model = '') => `resistor whitespace
V1 in 0 1
R1 in out 1k ${suffix}
R2 out 0 1k
${model}
.op
.end`;

async function output(source: string): Promise<number> {
  const result = await simulate(source);
  return result.dc!.voltage('out');
}

describe('resistor whitespace instance parameters', () => {
  it('distinguishes a multiplier pair from a positional model named m', async () => {
    expect(await output(deck('m 2'))).toBeCloseTo(2 / 3, 10);
    expect(await output(deck('m=2'))).toBeCloseTo(2 / 3, 10);
    expect(await output(deck('m 2', '.model m r (r=3k)'))).toBeCloseTo(0.998003992015968, 10);
    expect(await output(deck('m=2', '.model m r (r=3k)'))).toBeCloseTo(2 / 3, 10);
  });
});
