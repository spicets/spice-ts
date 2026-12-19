import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT fixture with independently forced B-E and B-C voltages.
const deck = (parameters: string) => `Repeated BJT junction area
VC c 0 0.1
VB b 0 0.6
Q1 c b 0 qm ${parameters}
.model qm NPN(IS=1e-14 BF=100 ISE=1e-12 ISC=1e-12)
.op
.end`;

describe('repeated BJT junction areas (#2938)', () => {
  it('parses and simulates the final assignments', async () => {
    const repeated = deck('AREAB=2 AREAB=3 AREAC=2 AREAC=4');
    expect(() => parse(repeated).compile()).not.toThrow();
    const actual = await simulate(repeated);
    const final = await simulate(deck('AREAB=3 AREAC=4'));
    expect(actual.dc!.current('VC')).toBe(final.dc!.current('VC'));
    expect(actual.dc!.current('VB')).toBe(final.dc!.current('VB'));
  });
});
