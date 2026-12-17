// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. Native numeric reader: ngspice-47 inpeval.c.
const deck = (m: string) => `Behavioral resistor native M
V1 out 0 1
Vc ctrl 0 0
R1 out 0 r={1000+v(ctrl)} m=${m}
.op
.end
`;

describe('behavioral resistor native M', () => {
  it('uses the native scale rather than embedded RKM digits in public OP', async () => {
    const actual = (await simulate(deck('1k2'))).dc!.current('V1');
    const explicit = (await simulate(deck('1000'))).dc!.current('V1');
    expect(Math.abs(actual + 1)).toBeLessThanOrEqual(1e-10);
    expect(Math.abs(actual - explicit)).toBeLessThanOrEqual(1e-10);
  });
});
