import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (params: string) => `MOS mixed geometry
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM ${params}
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;

describe('MOS mixed instance geometry (#2906)', () => {
  it('uses whitespace length and multiplicity in a solved circuit', async () => {
    const mixed = (await simulate(deck('w=20u l 2u m 3'))).dc!.current('Vd');
    const canonical = (await simulate(deck('w=20u l=2u m=3'))).dc!.current('Vd');
    expect(Math.abs(mixed - canonical)).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(canonical));
    expect(Math.abs(mixed - -0.0024)).toBeLessThanOrEqual(1e-12 + 1e-6 * 0.0024);
  });
});
