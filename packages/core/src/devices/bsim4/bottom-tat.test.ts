import { describe, expect, it } from 'vitest';
import { setupBsim4Instance, setupBsim4Model } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { evaluateBsim4 } from './load.js';
import { UnsupportedModelParameterError } from '../../errors.js';

describe('BSIM4 bottom trap-assisted leakage', () => {
  it('adds source reverse leakage when JTSS is enabled', () => {
    const evaluate = (jtss: number) => {
      const model = setupBsim4Model({ jtss, jtsd: 0 });
      const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6, as: 1e-12 }, { d: 1, g: 2, s: 0, b: 3 });
      return evaluateBsim4(preprocessBsim4(model, instance), model.given, { vgs: 0, vds: 0, vbs: -1 });
    };
    expect(evaluate(1).cbs).toBeLessThan(evaluate(0).cbs);
  });
  it('inherits drain parameters and isolates repeated instance temperatures', () => {
    const model = setupBsim4Model({ jtss: 100, njts: 12, xtss: 0.3, tnjts: 0.1, vtss: 4 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6, as: 1e-12, ad: 2e-12 }, { d: 1, g: 2, s: 0, b: 3 });
    const cold = preprocessBsim4(model, instance, 300.15);
    const hot = preprocessBsim4(model, instance, 373.15);
    expect(preprocessBsim4(model, instance, 300.15)).toEqual(cold);
    expect(cold.sourceJunction.tat!.nvt).toBe(cold.drainJunction.tat!.nvt);
    expect(cold.drainJunction.tat!.saturationCurrent).toBe(2 * cold.sourceJunction.tat!.saturationCurrent);
    expect(hot.sourceJunction.tat!.saturationCurrent).toBeGreaterThan(cold.sourceJunction.tat!.saturationCurrent);
    const second = setupBsim4Instance(model, { l: 1e-6, w: 1e-6, as: 4e-12 }, { d: 4, g: 5, s: 0, b: 3 });
    preprocessBsim4(model, second, 373.15);
    expect(preprocessBsim4(model, instance, 300.15)).toEqual(cold);
  });
  it('keeps disabled densities bit-identical despite changed TAT coefficients', () => {
    const evaluate = (params: Record<string, number>) => {
      const model = setupBsim4Model(params);
      const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6, as: 1e-12, ad: 2e-12 }, { d: 1, g: 2, s: 0, b: 3 });
      return evaluateBsim4(preprocessBsim4(model, instance, 373.15), model.given, { vgs: 0, vds: 0.1, vbs: -1 });
    };
    expect(evaluate({ jtss: 0, jtsd: 0, njts: 10, njtsd: 15, xtss: 0.3, xtsd: 0.5 })).toEqual(evaluate({}));
  });
  it.each(['vtss', 'vtsd'])('rejects negative %s during preprocessing', parameter => {
    const model = setupBsim4Model({ [parameter]: -1, jtss: 1, jtsd: 1 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6, as: 1e-12, ad: 1e-12 }, { d: 1, g: 2, s: 0, b: 3 });
    expect(() => preprocessBsim4(model, instance)).toThrow(UnsupportedModelParameterError);
  });
  it.each([['vtss', 'jtss'], ['vtsd', 'jtsd']])('rejects singular zero %s when %s is enabled', (threshold, density) => {
    const model = setupBsim4Model({ vtss: 4, vtsd: 4, [threshold]: 0, [density]: 1 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6, as: 1e-12, ad: 1e-12 }, { d: 1, g: 2, s: 0, b: 3 });
    expect(() => preprocessBsim4(model, instance)).toThrow(UnsupportedModelParameterError);
  });
  it('accepts zero thresholds when both TAT densities are disabled', () => {
    const model = setupBsim4Model({ vtss: 0, vtsd: 0, jtss: 0, jtsd: 0 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6 }, { d: 1, g: 2, s: 0, b: 3 });
    expect(() => preprocessBsim4(model, instance)).not.toThrow();
  });
  it.each(['jtssws', 'jtsswd', 'jtsswgs', 'jtsswgd'])('rejects unported %s', parameter => {
    const model = setupBsim4Model({ [parameter]: 1 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 1e-6 }, { d: 1, g: 2, s: 0, b: 3 });
    expect(() => preprocessBsim4(model, instance)).toThrow(UnsupportedModelParameterError);
  });
});
