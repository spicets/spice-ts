import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

const deck = (control: boolean) => `JFET DC savecurrents, self-authored MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM area=2 m=3
.model JM NJF(VTO=-2 BETA=1m LAMBDA=0.01)
.options savecurrents
${control ? '.control\nsave all\ndc Vg -1 -0.5 0.25\necho retained\n.endc' : '.dc Vg -1 -0.5 0.25'}
.end`;

describe('JFET DC automatic saved currents', () => {
  it.each([false, true])('returns all currents with retained control %s', async control => {
    const result = await simulate(deck(control));
    const sweep = control ? result.control!.runs[0].result.dcSweep! : result.dcSweep!;
    for (const key of ['id', 'ig', 'is', 'igd']) {
      expect(sweep.deviceVectors.get(`@j1[${key}]`)).toHaveLength(3);
    }
    for (const [i, expected] of [0.00612, 0.0095625, 0.01377].entries()) {
      expect(Math.abs(sweep.deviceVectors.get('@j1[id]')![i] - expected)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected));
    }
    const expectedIgd = [-9.05999994831065e-12, -8.30999993289316e-12, -7.55999991068080e-12];
    for (const [i, expected] of expectedIgd.entries()) {
      expect(Math.abs(sweep.deviceVectors.get('@j1[igd]')![i] - expected)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected));
    }
    for (const [key, values] of [
      ['ig', [-1.21199985526982e-11, -1.06199966247748e-11, -9.11998874578117e-12]],
      ['is', [-6.11999999694000e-3, -9.56249999769000e-3, -1.37699999984400e-2]],
    ] as const) {
      for (const [i, expected] of values.entries()) {
        expect(Math.abs(sweep.deviceVectors.get(`@j1[${key}]`)![i] - expected)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected));
      }
    }
  });

  it.each([
    ['NJF', 1, '', [0.02485624039266190, 0.00001089575405125361, 4.676350415107771e-9, -9.77739792422092e-11, -1.00213851083045e-10]],
    ['NJF', 1, 'area=2 m=3', [0.1491374423544714, 0.00006537452340752163, 2.805780249064663e-8, -5.86343875453255e-10, -6.00383106498269e-10]],
    ['PJF', -1, '', [-1.00213851083045e-10, -9.77739792422092e-11, 4.676350415107771e-9, 0.00001089575405125361, 0.02485624039266190]],
    ['PJF', -1, 'area=2 m=3', [-6.00383106498269e-10, -5.86343875453255e-10, 2.805780249064663e-8, 0.00006537452340752163, 0.1491374423544714]],
  ] as const)('matches ngspice gate-drain current for %s %s %s', async (model, polarity, scale, reference) => {
    const base = `JFET DC oracle, self-authored MIT
VD d 0 0
VG g 0 ${polarity * 0.1}
J1 d g 0 JM ${scale}
.model JM ${model} (VTO=${polarity * -2} BETA=1m IS=1e-10)
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.dc VD -0.4 0.4 0.2
.end`;
    const baseline = (await simulate(base)).dcSweep!;
    const sweep = (await simulate(base.replace('.options ', '.save @j1[id] @j1[igd] @j1[igd]\n.options savecurrents '))).dcSweep!;
    for (const key of ['id', 'ig', 'is', 'igd']) expect(sweep.deviceVectors.get(`@j1[${key}]`)).toHaveLength(5);
    expect([...sweep.deviceVectors.keys()].filter(k => k === '@j1[igd]')).toHaveLength(1);
    for (const [i, value] of reference.entries()) {
      expect(Math.abs(sweep.deviceVectors.get('@j1[igd]')![i] - value)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(value));
      const id = sweep.deviceVectors.get('@j1[id]')![i];
      const ig = sweep.deviceVectors.get('@j1[ig]')![i];
      const is = sweep.deviceVectors.get('@j1[is]')![i];
      expect(Math.abs(id + ig + is)).toBeLessThanOrEqual(1e-12);
    }
    for (const [key, values] of baseline.voltages) expect([...sweep.voltages.get(key)!]).toEqual([...values]);
    for (const [key, values] of baseline.currents) expect([...sweep.currents.get(key)!]).toEqual([...values]);
  });
});
