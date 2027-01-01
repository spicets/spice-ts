import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { compileBehavioralExpression, parseBehavioralExpression, type BehavioralInstanceParams } from '../parser/behavioral-expression.js';
import { BehavioralCurrentSource, BehavioralVoltageSource } from './behavioral-source.js';
import type { StampContext } from './device.js';

const expression = () => compileBehavioralExpression(parseBehavioralExpression('v(in)*v(in)+temper'));
class CurrentSource extends BehavioralCurrentSource {
  snapshot() { return [this.factor, ...this.gradient]; }
}
class VoltageSource extends BehavioralVoltageSource {
  snapshot() { return [this.factor, ...this.gradient]; }
}
const make = (kind: 'current' | 'voltage', params: BehavioralInstanceParams = {}) => kind === 'current'
  ? new CurrentSource('B1', [0, -1, 1], expression(), params)
  : new VoltageSource('B1', [0, -1, 1], 0, expression(), params);

function load(source: ReturnType<typeof make>) {
  const values = new Float64Array(12);
  const ctx: StampContext = {
    numNodes: 2, time: 0, dt: 0, sourceScale: 1, useDcSourceValue: true,
    getVoltage: () => 2, getCurrent: () => 0,
    stampG: (row, col, value) => { values[row * 3 + col] += value; },
    stampB: (row, value) => { values[9 + row] += value; },
    stampC: () => {},
  };
  source.stamp(ctx);
  return Buffer.from(values.buffer).toString('hex');
}

const invalid = [NaN, Infinity, -Infinity];

describe('behavioral source finite temperatures', () => {
  for (const kind of ['current', 'voltage'] as const) {
    for (const value of invalid) {
      it(`${kind} rejects update ${value} atomically`, () => {
        const source = make(kind, { tc1: 0.01 });
        const control = make(kind, { tc1: 0.01 });
        source.setTemperature(37);
        control.setTemperature(37);
        expect(load(source)).toBe(load(control));
        const previous = source.lastValue;
        const snapshot = source.snapshot();
        expect(() => source.setTemperature(value)).toThrow(InvalidCircuitError);
        expect(() => source.setTemperature(value)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
        expect(source.getTemperature()).toBe(37);
        expect(source.lastValue).toBe(previous);
        expect(source.snapshot()).toEqual(snapshot);
        expect(load(source)).toBe(load(control));
        source.setTemperature(47);
        control.setTemperature(47);
        expect(load(source)).toBe(load(control));
      });
    }
    for (const key of ['temp', 'dtemp', 'tc1', 'tc2'] as const) {
      for (const value of invalid) {
        it(`${kind} rejects ${key}=${value} at construction`, () => {
          expect(() => make(kind, { [key]: value })).toThrow(InvalidCircuitError);
        });
      }
    }
    it(`${kind} rejects overflow and reciprocal zero on construction and update`, () => {
      expect(() => make(kind, { temp: 29, tc1: Number.MAX_VALUE })).toThrow(InvalidCircuitError);
      expect(() => make(kind, { temp: 28, tc1: -1, reciproctc: true })).toThrow(InvalidCircuitError);
      const source = make(kind, { tc1: -1, reciproctc: true });
      const control = make(kind, { tc1: -1, reciproctc: true });
      expect(load(source)).toBe(load(control));
      expect(() => source.setTemperature(28)).toThrow(InvalidCircuitError);
      const overflow = make(kind, { tc2: 1 });
      expect(() => overflow.setTemperature(Number.MAX_VALUE)).toThrow(InvalidCircuitError);
      expect(overflow.getTemperature()).toBe(27);
      expect(source.getTemperature()).toBe(27);
      expect(load(source)).toBe(load(control));
      source.setTemperature(29);
      control.setTemperature(29);
      expect(load(source)).toBe(load(control));
    });
    it(`${kind} accepts zero and negative factors and respects instance temp precedence`, () => {
      const zero = make(kind, { tc1: -1, temp: 28, dtemp: 100 });
      const negative = make(kind, { tc1: -1, temp: 29, dtemp: 100 });
      const reciprocal = make(kind, { tc1: -1, temp: 30, reciproctc: true });
      zero.setTemperature(-300);
      negative.setTemperature(-300);
      reciprocal.setTemperature(-300);
      expect(zero.getTemperature()).toBe(-300);
      expect(zero.lastValue).toBe(0);
      expect(load(zero)).not.toBe(load(negative));
      expect(load(negative)).not.toBe(load(reciprocal));
    });
  }
});
