import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { parseMOSInstanceParams } from './mos-instance-parser.js';
import { parseNumber } from './tokenizer.js';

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

  it.each([
    ['W=1u5', 1e-6], ['L=+2u5', 2e-6], ['M=1e2k', 1e5],
    ['AD=1p5', 1e-12], ['AS=+2p5', 2e-12], ['PD=1u5', 1e-6],
    ['PS=2e1u', 2e-5], ['NRD=1k5', 1000], ['NRS=+2m5', 0.002],
    ['TEMP=-2m5', -0.002], ['DTEMP=+2e1m', 0.02], ['M=25', 25],
  ])('matches native numeric assignment %s', (assignment, expected) => {
    const key = assignment.split('=')[0];
    expect(parseMOSInstanceParams([assignment], 0)[key]).toBe(expected);
  });

  it('preserves generic RKM and rejects invalid numeric values', () => {
    expect(parseNumber('1k5')).toBe(1500);
    expect(() => parse(deck('bogus'))).toThrow(/Cannot parse number/);
  });

  it('preserves model selection for 3, 4 and 5 nodes and THERMAL', () => {
    for (const nodes of ['d g 0', 'd g 0 b', 'd g 0 b t']) {
      const text = `MOS\nM1 ${nodes} nm M=1k5 THERMAL\n.model nm NMOS(LEVEL=1)\n.end`;
      expect(parse(text).toNetlist()).toMatch(new RegExp(`M1 ${nodes} nm .*M=1000`, 'i'));
    }
  });

  it('matches ngspice PMOS current', async () => {
    const pmos = deck('1k5').replace('Vd d 0 1', 'Vd d 0 -1')
      .replace('Vg g 0 2', 'Vg g 0 -2').replace('NMOS(LEVEL=1 VTO=0.7', 'PMOS(LEVEL=1 VTO=-0.7');
    const current = (await simulate(pmos)).dc!.current('Vd');
    expect(Math.abs((current - 0.8) / 0.8)).toBeLessThanOrEqual(1e-5);
  });
});
