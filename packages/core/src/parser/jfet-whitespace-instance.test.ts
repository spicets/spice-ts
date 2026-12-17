import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (parameters: string) => `JFET whitespace instance
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM ${parameters}
.model JM NJF(VTO=-2 BETA=1m)
.op
.end
`;

describe('JFET whitespace instance parameters', () => {
  it('matches assigned M and ngspice-47 operating point', async () => {
    const whitespace = (await simulate(deck('M 2'))).dc!.current('Vd');
    const assigned = (await simulate(deck('M=2'))).dc!.current('Vd');
    expect(whitespace).toBe(assigned);
    expect(Math.abs(whitespace - -0.0045)).toBeLessThanOrEqual(1e-10);
  });
});
