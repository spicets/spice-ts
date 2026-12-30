import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { InvalidCircuitError } from './errors.js';
import { resolveHFET1Instance, resolveHFET1Model } from './devices/hfet1-model.js';
import { HFET1 } from './devices/hfet1.js';

describe('HFETA finite state', () => {
  it('rejects unrepresentable geometry during public compilation', () => {
    const deck = `HFETA geometry
vd d 0 1
vg g 0 0
z1 d g 0 h l=1e200 w=1e200
.model h nhfet level=5
.op
.end`;
    expect(() => parse(deck).compile()).toThrow(InvalidCircuitError);
  });

  it.each([NaN, Infinity, -Infinity])('rejects nonfinite geometry %s', value => {
    expect(() => resolveHFET1Instance({ L: value })).toThrow(InvalidCircuitError);
    expect(() => resolveHFET1Instance({ W: value })).toThrow(InvalidCircuitError);
  });

  it.each([NaN, Infinity, -Infinity])('rejects nonfinite model values %s', value => {
    expect(() => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, SIGMA0: value } })).toThrow(InvalidCircuitError);
  });

  it('rejects unrepresentable temperature-adjusted threshold before stamping', () => {
    const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, KVTO: 1e308 } });
    expect(() => new HFET1('z1', [0, 1, -1], model, resolveHFET1Instance(), 100)).toThrow(InvalidCircuitError);
  });

  it('accepts default geometry, inert leakage and explicit temperature', () => {
    const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, JS1S: 0, JS1D: 0 } });
    expect(() => new HFET1('z1', [0, 1, -1], model, resolveHFET1Instance({ TEMP: 27, DTEMP: 20 }))).not.toThrow();
    expect(() => resolveHFET1Instance({ L: 1e150, W: 1e150 })).not.toThrow();
  });
});
