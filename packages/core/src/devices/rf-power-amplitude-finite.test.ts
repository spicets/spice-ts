import { describe, expect, it } from 'vitest';
import { VoltageSource } from './voltage-source.js';

describe('RF power-port amplitude', () => {
  it('preserves finite amplitudes when the intermediate power product overflows', () => {
    const source = new VoltageSource('V1', [0, -1, 1], 0, { type: 'dc', value: 0 }, {
      number: 1, z0: 1e-308, power: { watts: 1e308, frequency: 1 },
    });
    expect(Math.abs(source.getVoltageAtTime(0) / 2 - 1)).toBeLessThan(1e-14);
    expect(Number.isFinite(source.getVoltageAtTime(0.25))).toBe(true);
    expect(Math.abs(source.getVoltageAtTime(0.5) / -2 - 1)).toBeLessThan(1e-14);
  });

  it.each([
    [1e-308, 1e308, 2],
    [1e-300, 1e-300, 2e-300],
    [Number.MIN_VALUE, Number.MIN_VALUE, 2 * Number.MIN_VALUE],
    [1e-300, 1e-20, 2e-160],
    [0.001, 50, Math.sqrt(0.2)],
  ])('preserves amplitude for watts=%s and z0=%s', (watts, z0, expected) => {
    const source = new VoltageSource('V1', [0, -1, 1], 0, { type: 'dc', value: 0 }, {
      number: 1, z0, power: { watts, frequency: 1 },
    });
    expect(Math.abs(source.getVoltageAtTime(0) / expected - 1)).toBeLessThan(1e-14);
  });

  it('evaluates a finite extreme frequency at zero and a quarter period', () => {
    const source = new VoltageSource('V1', [0, -1, 1], 0, { type: 'dc', value: 0 }, {
      number: 1, z0: 50, power: { watts: 0.001, frequency: 1e308 },
    });
    expect(source.getVoltageAtTime(0)).toBeCloseTo(Math.sqrt(0.2), 14);
    expect(source.getVoltageAtTime(2.5e-309)).toBeCloseTo(0, 14);
    expect(source.getVoltageAtTime(5e-309)).toBeCloseTo(-Math.sqrt(0.2), 14);
  });

  it('keeps zero power and ordinary DC sources unchanged', () => {
    const port = new VoltageSource('V1', [0, -1, 1], 0, { type: 'dc', value: 7 }, {
      number: 1, z0: 50, power: { watts: 0, frequency: 1 },
    });
    expect(port.getVoltageAtTime(0)).toBe(0);
    expect(new VoltageSource('V2', [0, -1], 0, { type: 'dc', value: 7 }).getVoltageAtTime(0)).toBe(7);
  });
});
