import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { CurrentSwitch, resolveSwitchModel, VoltageSwitch } from './switch.js';

const badValues = [NaN, Infinity, -Infinity];
const validModel = { threshold: 1, hysteresis: -0.2, onConductance: 1, offConductance: 1e-4 };

describe('switch model finite validation (#3339)', () => {
  for (const [type, keys] of [['SW', ['VT', 'VH', 'RON', 'ROFF']], ['CSW', ['IT', 'IH', 'RON', 'ROFF']]] as const) {
    for (const key of keys) {
      for (const value of badValues) {
        it(`rejects ${type} ${key}=${value}`, () => {
          expect(() => resolveSwitchModel(type, { [key]: value }, 1e-12)).toThrow(InvalidCircuitError);
        });
      }
    }
    for (const key of ['RON', 'ROFF']) {
      for (const value of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE]) {
        it(`rejects ${type} ${key} reciprocal overflow for ${value}`, () => {
          expect(() => resolveSwitchModel(type, { [key]: value }, 1e-12)).toThrow(InvalidCircuitError);
        });
      }
    }
    for (const value of badValues) {
      it(`rejects ${type} nonfinite default gmin ${value}`, () => {
        expect(() => resolveSwitchModel(type, {}, value)).toThrow(InvalidCircuitError);
        expect(resolveSwitchModel(type, { ROFF: 10 }, value).model.offConductance).toBe(0.1);
      });
    }
    it(`preserves ${type} finite signed parameters and ignores unknown nonfinite values`, () => {
      const { model, warnings } = resolveSwitchModel(type, { [keys[0]]: -1, [keys[1]]: -0.2, RON: -2, ROFF: -4, UNKNOWN: NaN }, 1e-12);
      expect(model).toEqual({ threshold: -1, hysteresis: -0.2, onConductance: -0.5, offConductance: -0.25 });
      expect(warnings).toHaveLength(1);
    });
  }
  for (const field of ['threshold', 'hysteresis', 'onConductance', 'offConductance'] as const) {
    for (const value of badValues) {
      it(`rejects direct SW and CSW model ${field}=${value} before stamping`, () => {
        const model = { ...validModel, [field]: value };
        expect(() => new VoltageSwitch('s1', [0, -1, 1, -1], model, false)).toThrow(InvalidCircuitError);
        expect(() => new CurrentSwitch('w1', [0, -1], 0, model, false)).toThrow(InvalidCircuitError);
      });
    }
  }
});
