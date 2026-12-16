import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47: ngspice -b <deck> with .control,
// op, print @power[kp] i(vd), .endc before .end: 0.001 and -0.0025 A.
const deck = (kp: string) => `VDMOS numeric oracle
Vd d 0 1
Vg g 0 5
M1 d g 0 0 power
.model power VDMOS(VTO=2 KP=${kp} RD=0 RS=0)
.op
.end`;

describe('VDMOS model native numbers (#2800)', () => {
  it('public parser reads the native scale, not RKM', () => {
    expect(parse(deck('1m5')).compile().models.get('power')?.params.KP).toBe(0.001);
  });

  it('matches ngspice OP drain current', async () => {
    const actual = (await simulate(deck('1m5'))).dc!.current('Vd');
    console.info('VDMOS OP current:', actual);
    expect(Math.abs(actual - -0.0025)).toBeLessThanOrEqual(1e-8 * 0.0025);
  });
});
