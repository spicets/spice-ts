import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT probe, also runnable unchanged with ngspice-47 -b.
const deck = `native real options
V1 in 0 1
.options rshunt=1k5
.op
.end
`;

describe('native real-valued .options', () => {
  it('uses the ngspice shunt value in public parse and simulation', async () => {
    expect(parse(deck).simulationOptions.rshunt).toBe(1000);
    const actual = (await simulate(deck)).dc!.current('V1');
    const decimal = (await simulate(deck.replace('1k5', '1000'))).dc!.current('V1');
    expect(Math.abs(actual - -0.001)).toBeLessThan(1e-12);
    expect(actual).toBe(decimal);
  });
});
