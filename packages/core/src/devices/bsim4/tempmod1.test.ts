import { describe, expect, it } from 'vitest';
import { setupBsim4Instance, setupBsim4Model } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { BSIM4 } from './device.js';

const nodes = { d: 1, g: 2, s: 0, b: 0 };
const card = { version: '4.8.2', ua: 1e-9, ub: 1e-19, uc: -1e-11, ud: 1e-10,
  ua1: 0.001, ub1: 0.002, uc1: -0.001, ud1: 0.003, at: 0.001, prt: 0.002,
  vsat: 1e5, rdsw: 100, rdswmin: 20 };

describe('BSIM4 TEMPMOD=1 temperature law', () => {
  it('uses multiplicative mobility, velocity and resistance corrections', () => {
    const model = setupBsim4Model({ ...card, tempmod: 1 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 4e-6, nf: 2 }, nodes);
    const result = preprocessBsim4(model, instance, 358.15);
    const close = (actual: number, expected: number) => expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-12);
    close(result.size.ua, card.ua * (1 + card.ua1 * 58));
    close(result.size.ub, card.ub * (1 + card.ub1 * 58));
    close(result.size.uc, card.uc * (1 + card.uc1 * 58));
    close(result.size.ud, card.ud * (1 + card.ud1 * 58));
    expect(result.size.vsattemp).toBeCloseTo(card.vsat * (1 - card.at * 58), 6);
    expect(result.size.rds0).toBeCloseTo(card.rdsw * (1 + card.prt * 58) / 2, 6);
    expect(result.size.rdswmin).toBeCloseTo(card.rdswmin * (1 + card.prt * 58) / 2, 6);
  });
  it('distinguishes mode zero and isolates repeated temperatures across shared instances', () => {
    const model = setupBsim4Model({ ...card, tempmod: 1 });
    const first = setupBsim4Instance(model, { l: 1e-6, w: 4e-6, nf: 2 }, nodes);
    const second = setupBsim4Instance(model, { l: 0.6e-6, w: 3e-6, nf: 1 }, nodes);
    const cold = preprocessBsim4(model, first, 258.15);
    const hot = preprocessBsim4(model, second, 358.15);
    expect(preprocessBsim4(model, first, 258.15)).toEqual(cold);
    expect(preprocessBsim4(model, second, 358.15)).toEqual(hot);
    const zero = setupBsim4Model({ ...card, tempmod: 0 });
    const legacy = preprocessBsim4(zero, setupBsim4Instance(zero, { l: 1e-6, w: 4e-6, nf: 2 }, nodes), 258.15);
    expect(legacy.size.ua).toBeCloseTo(card.ua + card.ua1 * (258.15 / 300.15 - 1), 12);
    expect(cold.size.ua).not.toBe(legacy.size.ua);
  });
  it('restores device output after changing operating temperature repeatedly', () => {
    const device = new BSIM4('M', [0, 1, -1, -1], { ...card, tempmod: 1 }, { l: 1e-6, w: 4e-6, nf: 2 }, 1);
    const bias = { vgs: 1.1, vds: 0.7, vbs: -0.2 };
    device.setTemperature(-15);
    const cold = device.evaluate(bias);
    device.setTemperature(85);
    expect(device.evaluate(bias).ids).not.toBe(cold.ids);
    device.setTemperature(-15);
    expect(device.evaluate(bias)).toEqual(cold);
  });
  for (const polarity of [1, -1] as const) for (const temp of [-15, 27, 85]) {
    it(`has finite-difference channel derivatives for polarity=${polarity} temperature=${temp}`, () => {
      const device = new BSIM4('M', [0, 1, -1, -1], { ...card, tempmod: 1 }, { l: 1e-6, w: 4e-6, nf: 2 }, polarity);
      device.setTemperature(temp);
      const bias = { vgs: 1.1, vds: 0.7, vbs: -0.2 };
      const op = device.evaluate(bias);
      for (const [voltage, derivative] of [['vgs', 'gm'], ['vds', 'gds'], ['vbs', 'gmbs']] as const) {
        const h = 1e-5;
        const plus = device.evaluate({ ...bias, [voltage]: bias[voltage] + h }).ids;
        const minus = device.evaluate({ ...bias, [voltage]: bias[voltage] - h }).ids;
        const numerical = (plus - minus) / (2 * h);
        expect(Math.abs(numerical - op[derivative])).toBeLessThan(1e-10 + 2e-5 * Math.abs(numerical));
      }
    });
  }
});
