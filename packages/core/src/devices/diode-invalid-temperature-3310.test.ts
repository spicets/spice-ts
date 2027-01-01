import { describe, expect, it } from 'vitest';
import { Diode } from './diode.js';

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
});
