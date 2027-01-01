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
});
