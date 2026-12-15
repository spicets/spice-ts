import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { BJT } from '../devices/bjt.js';

// Self-authored MIT fixture. ngspice-47: ngspice -b <deck> with
// .control / op / print @q1[temp] i(vc) / quit / .endc.
const deck = (instance: string) => `BJT temperature numeric #2812
VC c 0 0.1
VB b 0 0.05
Q1 c b 0 qm ${instance}
.model qm NPN(IS=1e-14 BF=100 CJE=1n CJC=1n)
.op
.end`;

describe('BJT temperature and IC numeric literals (#2812)', () => {
  it('resolves TEMP=2k5 to 2000 C through the public API', async () => {
    const circuit = parse(deck('TEMP=2k5'));
    const q = circuit.compile().devices.find(device => device.name === 'Q1') as BJT;
    expect(q.getTemperature()).toBe(2000);
    const actual = (await simulate(deck('TEMP=2k5'))).dc!.current('VC');
    const explicit = (await simulate(deck('TEMP=2000'))).dc!.current('VC');
    expect(actual).toBe(explicit);
    expect(Math.abs(actual - (-4.83933e4)) / 4.83933e4).toBeLessThanOrEqual(1e-5);
  });
});
