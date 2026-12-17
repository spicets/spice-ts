// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT deck, ngspice-47: ngspice -n -b -r out.raw deck.cir
const deck = (length: string, resistance: string) => `URC native numbers
V1 in 0 1
U1 in out 0 um L=${length} N=3
.model um URC(RPERL=${resistance} CPERL=1p)
R1 out 0 1k
.op
.end
`;

describe('URC native numbers (#2878)', () => {
  it('interprets embedded instance and model scales as native prefixes', async () => {
    const actual = (await simulate(deck('1m2', '1k2'))).dc!;
    const canonical = (await simulate(deck('1m', '1k'))).dc!;
    expect(actual.voltage('out')).toBe(canonical.voltage('out'));
    expect(actual.current('V1')).toBe(canonical.current('V1'));
  });
});
