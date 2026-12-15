import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (m: string) => `MOS numeric instance
Vd d 0 1
Vg g 0 2
M1 d g 0 0 nm W=10u L=1u M=${m}
.model nm NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;

describe('MOS instance numeric parsing (#2784)', () => {
  it('public parser uses native multiplier rather than embedded RKM', () => {
    expect(parse(deck('1k5')).toNetlist()).toMatch(/M=1000\b/i);
  });

  it('public OP matches ngspice-47 and 1k, not 1500', async () => {
    const embedded = (await simulate(deck('1k5'))).dc!.current('Vd');
    const scaled = (await simulate(deck('1k'))).dc!.current('Vd');
    const rkm = (await simulate(deck('1500'))).dc!.current('Vd');
    expect(Math.abs((embedded - -0.8) / -0.8)).toBeLessThanOrEqual(1e-5);
    expect(embedded).toBe(scaled);
    expect(Math.abs((rkm - -1.2) / -1.2)).toBeLessThanOrEqual(1e-5);
  });
});
