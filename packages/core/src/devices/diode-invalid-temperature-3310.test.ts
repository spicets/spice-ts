import { describe, expect, it } from 'vitest';
import { Diode } from './diode.js';
import { parse } from '../parser/index.js';
import { resolveOptions } from '../types.js';
import { solveDCSweep } from '../analysis/dc-sweep.js';

const invalid = [NaN, Infinity, -Infinity, -273.15, -300];

describe('diode invalid effective temperature (#3310)', () => {
  it.each(invalid)('rejects %s without changing the last valid state', value => {
    const diode = new Diode('D1', [0, -1], { RS: 10, TRS1: 0.01 });
    diode.setTemperature(50);
    const before = { params: { ...diode.params }, circuit: diode.getCircuitTemperature(), temperature: diode.getTemperature() };
    expect(() => diode.setTemperature(value)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(diode.getCircuitTemperature()).toBe(before.circuit);
    expect(diode.getTemperature()).toBe(before.temperature);
    expect(diode.params).toEqual(before.params);
    diode.setTemperature(80);
    expect(diode.getTemperature()).toBe(80);
  });

  it('honors TEMP over DTEMP and preserves circuit temperature in sensitivity clones', () => {
    const diode = new Diode('D1', [0, -1], {}, false, { TEMP: 50, DTEMP: -400 });
    diode.setTemperature(100);
    expect(diode.getTemperature()).toBe(50);
    const clone = diode.withSensitivityParameter('IS', 2e-14);
    expect(clone.getTemperature()).toBe(50);
    expect(clone.getCircuitTemperature()).toBe(100);
  });

  it.each(invalid)('accepts overridden ambient %s with a valid TEMP', value => {
    const diode = new Diode('D1', [0, -1], { RS: 10, TRS1: 0.01 }, false, { TEMP: 50, DTEMP: -400 });
    diode.setTemperature(100);
    const params = { ...diode.params };
    expect(() => diode.setTemperature(value)).not.toThrow();
    expect(diode.getTemperature()).toBe(50);
    expect(diode.getCircuitTemperature()).toBe(value);
    expect(diode.params).toEqual(params);
    const clone = diode.withSensitivityParameter('IS', 2e-14);
    expect(clone.getTemperature()).toBe(50);
    expect(clone.getCircuitTemperature()).toBe(value);
  });

  it('rejects an invalid effective DTEMP atomically', () => {
    const diode = new Diode('D1', [0, -1], {}, false, { DTEMP: -400 });
    diode.setTemperature(150);
    const params = { ...diode.params };
    expect(() => diode.setTemperature(100)).toThrow();
    expect(diode.getTemperature()).toBe(-250);
    expect(diode.params).toEqual(params);
  });

  it.each([false, true])('restores a deferred invalid default after a sweep (throw=%s)', shouldThrow => {
    const compiled = parse('Deferred diode\nV a 0 0.1\nD1 a 0 dm dtemp=-400\n.model dm d\n.end').compile();
    const diode = compiled.devices.find(device => device instanceof Diode)!;
    const before = { params: { ...diode.params }, circuit: diode.getCircuitTemperature(), temperature: diode.getTemperature() };
    const analysis = { type: 'dc' as const, source: 'TEMP', start: 150, stop: shouldThrow ? 100 : 200, step: shouldThrow ? -50 : 50 };
    if (shouldThrow) {
      expect(() => solveDCSweep(compiled, analysis, resolveOptions())).toThrow();
    } else {
      const result = solveDCSweep(compiled, analysis, resolveOptions());
      expect([...result.sweepValues]).toEqual([150, 200]);
      expect([...result.current('V')].every(Number.isFinite)).toBe(true);
    }
    expect(diode.getCircuitTemperature()).toBe(before.circuit);
    expect(diode.getTemperature()).toBe(before.temperature);
    expect(diode.params).toEqual(before.params);
    const clone = diode.withSensitivityParameter('IS', 2e-14);
    expect(clone.getCircuitTemperature()).toBe(before.circuit);
    expect(clone.getTemperature()).toBe(before.temperature);
  });
});
