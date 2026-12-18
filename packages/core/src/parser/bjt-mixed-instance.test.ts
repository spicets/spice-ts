import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (instance: string) => `BJT mixed instance
VC c 0 1
VB b 0 0.6
Q1 c b 0 QM ${instance}
.model QM NPN(IS=1e-14 BF=100)
.op
.end`;

describe('BJT mixed instance parameters', () => {
  it('solves mixed M like its equals form', async () => {
    const mixed = (await simulate(deck('area=2 m 3'))).dc!.current('VC');
    const canonical = (await simulate(deck('area=2 m=3'))).dc!.current('VC');
    expect(Math.abs(mixed - canonical)).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(canonical));
  });
});
