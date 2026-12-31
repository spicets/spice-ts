import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { resolveMESModel, resolveMESInstance, mesGateCharge, mesSeriesResistances } from './devices/mes-model.js';

const deck = (model: string, instance = '') => `MES finite state
Vd d 0 1
Vg g 0 0
Z1 d g 0 zm ${instance}
.model zm NMF (LEVEL=1 ${model})
.op
.end`;

describe('MES finite state', () => {
  it.each(['BETA=1e200', 'IS=1e200'])(
    'rejects unrepresentable %s scale at compile time', model => {
      expect(() => parse(deck(model, 'AREA=1e200')).compile()).toThrow(expect.objectContaining({
        name: 'InvalidCircuitError',
      }));
    },
  );
  it('rejects ALPHA whose intrinsic charge scale cannot be represented', () => {
    expect(() => parse(deck('ALPHA=1e-320')).compile()).toThrow(expect.objectContaining({ name: 'InvalidCircuitError' }));
  });
  it('rejects ALPHA whose squared intrinsic charge scale overflows before AC stamping', () => {
    const acDeck = deck('ALPHA=1e-200').replace('Vd d 0 1', 'Vd d 0 1 ac 1').replace('.op', '.ac lin 1 1 1');
    expect(() => parse(acDeck).compile()).toThrow(expect.objectContaining({
      name: 'InvalidCircuitError', message: expect.stringContaining('ALPHA'),
    }));
  });
  it('rejects ALPHA whose squared intrinsic charge scale underflows before AC stamping', () => {
    const acDeck = deck('ALPHA=1e200').replace('Vd d 0 1', 'Vd d 0 0 ac 1').replace('.op', '.ac lin 1 1 1');
    expect(() => parse(acDeck).compile()).toThrow(expect.objectContaining({
      name: 'InvalidCircuitError', message: expect.stringContaining('ALPHA'),
    }));
  });
  it('accepts a representable small charge scale at equal gate biases', () => {
    const circuit = parse(deck('ALPHA=1e150').replace('Vd d 0 1', 'Vd d 0 0 ac 1').replace('.op', '.ac lin 1 1 1'));
    expect(() => circuit.compile()).not.toThrow();
    const model = resolveMESModel({ name: 'zm', type: 'NMF', params: { ALPHA: 1e150 } });
    const charge = mesGateCharge(0, 0, model, resolveMESInstance());
    expect(Object.values(charge).every(Number.isFinite)).toBe(true);
  });
  it('accepts ALPHA when the squared intrinsic charge scale remains finite', () => {
    expect(() => parse(deck('ALPHA=1e-153')).compile()).not.toThrow();
  });
  it('rejects a finite scaled junction current with unrepresentable zero-bias conductance', () => {
    expect(() => parse(deck('IS=1e308')).compile()).toThrow(expect.objectContaining({ name: 'InvalidCircuitError' }));
  });
  it.each(['AREA=1e309', 'AREA=-1e309'])('rejects nonfinite text instance %s before stamping', instance => {
    expect(() => parse(deck('', instance)).compile()).toThrow();
  });
  it.each(['CGS', 'CGD'])('rejects unrepresentable %s scale', parameter => {
    expect(() => parse(deck(`${parameter}=1e200`, 'AREA=1e200')).compile()).toThrow(expect.objectContaining({ name: 'InvalidCircuitError' }));
  });
  it.each(['RD', 'RS'])('rejects unrepresentable %s series conductance', parameter => {
    expect(() => parse(deck(`${parameter}=1e-200`, 'AREA=1e200')).compile()).toThrow(expect.objectContaining({ name: 'InvalidCircuitError' }));
  });
  it.each([NaN, Infinity, -Infinity])('rejects nonfinite programmatic model and instance parameters %s', value => {
    for (const name of ['VTO', 'ALPHA', 'BETA', 'LAMBDA', 'B', 'RD', 'RS', 'CGS', 'CGD', 'PB', 'IS', 'FC', 'KF', 'AF']) {
      const model = { name: 'zm', type: 'NMF' as const, params: { [name]: value } };
      expect(() => resolveMESModel(model)).toThrow(expect.objectContaining({ name: 'InvalidCircuitError', message: expect.stringContaining(name) }));
      const circuit = parse(deck(''));
      circuit.addModel(model);
      expect(() => circuit.compile()).toThrow(expect.objectContaining({ name: 'InvalidCircuitError', message: expect.stringContaining(name) }));
    }
    for (const name of ['AREA', 'M', 'OFF']) {
      expect(() => resolveMESInstance({ [name]: value })).toThrow(expect.objectContaining({ name: 'InvalidCircuitError' }));
    }
  });
  it('preserves inert zero resistances and representable extremes', () => {
    expect(() => parse(deck('BETA=1e200 IS=1e-200 CGS=0 CGD=0', 'AREA=1e200 M=1e-200')).compile()).not.toThrow();
    const model = resolveMESModel({ name: 'z', type: 'NMF', params: { BETA: 0, IS: 1e-200 } });
    expect(mesSeriesResistances(model, resolveMESInstance({ AREA: 1e160, M: 1e160 }))).toEqual({ RD: 0, RS: 0 });
  });
});
