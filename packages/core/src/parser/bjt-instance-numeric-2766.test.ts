import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (param: string, type = 'NPN') => `BJT instance literal
VC c 0 ${type === 'NPN' ? 1 : -1}
VB b 0 ${type === 'NPN' ? 0.6 : -0.6}
Q1 c b 0 qm ${param}
.model qm ${type}(IS=1e-14 BF=100)
.op
.end`;

describe('BJT instance numeric literals (#2766)', () => {
  it.each(['NPN', 'PNP'])('%s M=1k5 uses ngspice suffix semantics, not RKM', async type => {
    expect(() => parse(deck('M=1k5', type))).not.toThrow();
    const actual = (await simulate(deck('M=1k5', type))).dc!.current('VC');
    const expected = (await simulate(deck('M=1000', type))).dc!.current('VC');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected)));
  });
});
