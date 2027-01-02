import { describe, expect, it } from 'vitest';
import { MNAAssembler } from '../mna/assembler.js';
import { Resistor } from './resistor.js';

const invalid = [NaN, Infinity, -Infinity];

it.each([-273.15, -300])('preserves finite temperature %s, including provisional DTEMP', temperature => {
  const r = new Resistor('R1', [0, -1], 1000, undefined, { temperature, tnom: temperature });
  expect(r.getTemperature()).toBe(temperature);
  const provisional = new Resistor('R2', [0, -1], 1000, undefined, { deltaTemperature: temperature - 27 });
  expect(provisional.getTemperature()).toBe(temperature);
  provisional.setTemperature(temperature);
  expect(provisional.getCircuitTemperature()).toBe(temperature);
});

function state(r: Resistor) {
  const dc = new MNAAssembler(1, 0);
  const ac = new MNAAssembler(1, 0);
  r.stamp(dc.getStampContext());
  r.stampSmallSignal(ac.getStampContext());
  return [r.getCircuitTemperature(), r.getTemperature(), r.resistance, r.conductance,
    r.acConductance, dc.G.get(0, 0), ac.G.get(0, 0)];
}

describe('resistor effective temperature validation (#3324)', () => {
  it.each(invalid)('rejects invalid instance temperature %s during construction', temperature => {
    expect(() => new Resistor('R1', [0, -1], 1000, undefined, { temperature }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each(invalid)('rejects invalid nominal temperature %s during construction', tnom => {
    expect(() => new Resistor('R1', [0, -1], 1000, undefined, { tnom }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each(invalid)('rejects invalid initial DTEMP composition %s', deltaTemperature => {
    expect(() => new Resistor('R1', [0, -1], 1000, undefined, { deltaTemperature }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each(invalid)('rejects invalid updates atomically: %s', temperature => {
    const r = new Resistor('R1', [0, -1], 1000, undefined,
      { tc1: 0.001, tc2: 0.00001, acResistance: 2000, multiplier: 2, scale: 3 });
    r.setTemperature(50);
    const before = state(r);
    expect(() => r.setTemperature(temperature)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(state(r)).toEqual(before);
    r.setTemperature(60);
    const control = new Resistor('R1', [0, -1], 1000, undefined,
      { tc1: 0.001, tc2: 0.00001, acResistance: 2000, multiplier: 2, scale: 3 });
    control.setTemperature(60);
    expect(state(r)).toEqual(state(control));
  });

  it('validates the composed DTEMP and preserves state on failure', () => {
    const r = new Resistor('R1', [0, -1], 1000, undefined, { deltaTemperature: 10 });
    r.setTemperature(30);
    expect(r.getTemperature()).toBe(40);
    const before = state(r);
    expect(() => r.setTemperature(Infinity)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(state(r)).toEqual(before);
  });

  it.each(invalid)('ignores unused ambient and DTEMP with instance TEMP: %s', ambient => {
    const r = new Resistor('R1', [0, -1], 1000, undefined,
      { temperature: 50, deltaTemperature: NaN, tc1: 0.01 });
    const resistance = r.resistance;
    r.setTemperature(ambient);
    expect(r.getTemperature()).toBe(50);
    expect(r.resistance).toBe(resistance);
  });
});
