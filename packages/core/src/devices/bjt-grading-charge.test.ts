import { describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import type { StampContext } from './device.js';

// Integral of the abrupt-junction capacitance, with the SPICE forward continuation.
function charge(v: number, c: number, potential: number, m: number, corner: number): number {
  const abrupt = (x: number) => c * potential * (1 - (1 - x / potential) ** (1 - m)) / (1 - m);
  if (v < corner * potential) return abrupt(v);
  const x = corner * potential;
  return abrupt(x) + c / (1 - corner) ** (1 + m)
    * ((1 - corner * (1 + m)) * (v - x) + m * (v * v - x * x) / (2 * potential));
}

describe('BJT temperature grading charge consumers', () => {
  it.each([-0.2, 0.1, 0.5])('integrates analytic charges at junction bias %s and restores TNOM', bias => {
    const device = new BJT('q', [0, 1, 2, 3], {
      CJE: 1e-9, CJC: 2e-9, CJS: 3e-9, VJE: 0.8, VJC: 0.7, VJS: 0.9,
      MJE: 0.33, MJC: 0.4, MJS: 0.2, TMJE1: 0.002, TMJC1: 0.003, TMJS1: 0.004,
      TLEVC: 1, FC: 0.3, XCJC: 1,
    });
    const voltages = new Float64Array(4);
    const rhs = new Float64Array(4);
    const ctx: StampContext = {
      stampG: () => {}, stampB: (n, value) => { rhs[n] += value; }, stampC: () => {},
      getVoltage: n => n < 0 ? 0 : voltages[n], getCurrent: () => 0,
      time: 0, dt: 1e-9, numNodes: 4, sourceScale: 1, useDcSourceValue: false,
    };
    for (const temp of [85, 27, -15, 27]) {
      device.setTemperature(temp);
      device.resetTransient();
      voltages.fill(0);
      device.acceptTransientStep(ctx);
      voltages[0] = -bias; voltages[2] = -bias; voltages[3] = 0;
      device.stampTransientCharge(ctx, { method: 'euler', dt: 1e-9 });
      const dt = temp - 27;
      const expected = [
        charge(bias, 1e-9, 0.8, 0.33 * (1 + 0.002 * dt), 0.3),
        charge(bias, 2e-9, 0.7, 0.4 * (1 + 0.003 * dt), 0.3),
        bias < 0 ? charge(bias, 3e-9, 0.9, 0.2 * (1 + 0.004 * dt), 1)
          : bias * 3e-9 * (1 + 0.2 * (1 + 0.004 * dt) * bias / (2 * 0.9)),
      ];
      const point = device['chargePoint'];
      for (const [i, actual] of [point.qBE, point.qBC, point.qSub].entries()) {
        expect(Math.abs(actual - expected[i])).toBeLessThan(1e-21);
      }
      device.acceptTransientStep(ctx);
      for (const [i, q] of expected.entries()) {
        expect(Math.abs(device['charges'].acceptedChargeCurrent(i) - q / 1e-9)).toBeLessThan(1e-12);
      }
      rhs.fill(0);
      device.stampAcceptedChargeCurrent(ctx);
      const [be, bc, sub] = expected.map(q => q / 1e-9);
      for (const [i, value] of [bc + sub, -be - bc, be, -sub].entries()) {
        expect(Math.abs(rhs[i] - value)).toBeLessThan(1e-12);
      }
    }
  });
});
