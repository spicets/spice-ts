import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { JFET } from '../devices/jfet.js';

function near(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-10 ? 1e-6 * Math.abs(expected) : 1e-12);
}

// Self-authored MIT netlists, ngspice-47 reference, repeated twice.
// https://github.com/ngspice/ngspice/tree/ngspice-47/src/spicelib/devices/jfet2
// ngspice licence: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
describe('LEVEL=2 JFET saved derivatives', () => {
  it.each([['NJF', 1], ['PJF', -1]] as const)('saves %s operating point and aligned DC sweep', async (type, sign) => {
    const base = `JFET2 self-authored MIT
Vd d 0 ${2 * sign}
Vg g 0 ${-0.5 * sign}
J1 d g 0 JM area=2 m=3
.model JM ${type}(level=2 VTO=-2 BETA=1m)
.temp 80
.save all @j1[gm] @j1[gds]
`;
    const op = (await simulate(`${base}.op\n.end`)).dc!;
    near(op.deviceVectors.get('@j1[gm]')![0], 0.016965758785481309);
    near(op.deviceVectors.get('@j1[gds]')![0], 0.00050593563259505154);
    const dc = (await simulate(`${base}.dc Vd ${-0.5 * sign} ${0.5 * sign} ${0.5 * sign}\n.end`)).dcSweep!;
    expect(Array.from(dc.sweepValues)).toEqual([-0.5 * sign, 0, 0.5 * sign]);
    const references = {
      gm: [-0.006048772811268358, 0, 0.006061157873556181],
      gds: [0.023284623095885273, 0.018, 0.011136653136616362],
    };
    for (const key of ['gm', 'gds'] as const) {
      const values = dc.deviceVectors.get(`@j1[${key}]`)!;
      expect(values.length).toBe(3);
      references[key].forEach((value, i) => near(values[i], value));
    }
  });

  it.each([['NJF', 1], ['PJF', -1]] as const)('matches %s cutoff, linear, reverse and saturation OP', async (type, sign) => {
    const cases = [
      [2, -3, 0, 0],
      [0.2, -1, 0.0024147260147581746, 0.00933303793498209],
      [-0.5, -0.5, -0.006048772811268358, 0.023284623095885273],
      [2, -0.5, 0.016965758785481309, 0.00050593563259505154],
    ];
    for (const [vd, vg, gm, gds] of cases) {
      const result = await simulate(`JFET2 self-authored MIT
Vd d 0 ${vd * sign}
Vg g 0 ${vg * sign}
J1 d g 0 JM area=2 m=3
.model JM ${type}(level=2 VTO=-2 BETA=1m)
.temp 80
.save all @j1[gm] @j1[gds]
.op
.end`);
      near(result.dc!.deviceVectors.get('@j1[gm]')![0], gm);
      near(result.dc!.deviceVectors.get('@j1[gds]')![0], gds);
    }
  });

  it('does not mutate device or solution when reading derivatives', () => {
    const device = new JFET('J1', [0, 1, 2], { LEVEL: 2, VTO: -2, BETA: 0.001 }, 1, { AREA: 2, M: 3 });
    const solution = new Float64Array([2, -0.5, 0]);
    const before = structuredClone(device);
    const voltages = Array.from(solution);
    const first = device.outputDerivatives(solution);
    expect(device.outputDerivatives(solution)).toEqual(first);
    expect(structuredClone(device)).toEqual(before);
    expect(Array.from(solution)).toEqual(voltages);
  });

  it('does not save derivatives unless requested', async () => {
    const result = await simulate(`JFET2 self-authored MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM
.model JM NJF(level=2 VTO=-2 BETA=1m)
.op
.end`);
    expect(result.dc!.deviceVectors.has('@j1[gm]')).toBe(false);
    expect(result.dc!.deviceVectors.has('@j1[gds]')).toBe(false);
  });

  it.each([
    ['gm', '.tran 1n 2n'], ['gds', '.ac lin 2 1k 2k'],
    ['id', '.op'], ['ig', '.dc Vd 0 1 0.5'], ['is', '.op'],
  ])('rejects unsupported LEVEL=2 %s with %s', async (vector, analysis) => {
    await expect(simulate(`JFET2 unsupported MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM
.model JM NJF(level=2 VTO=-2 BETA=1m)
.save @j1[${vector}]
${analysis}
.end`)).rejects.toThrow(/Unsupported saved device vector/i);
  });
});
