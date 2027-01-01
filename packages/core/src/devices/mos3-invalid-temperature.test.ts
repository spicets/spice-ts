import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { MOS3, resolveMOS3Model } from './mos3.js';

describe.each([3, 9] as const)('MOS level %i effective temperature', level => {
  it.each([NaN, Infinity, -Infinity, -273.15, -300])('rejects invalid setter input %s without changing state', value => {
    const device = new MOS3('M1', [1, 2, 0, 0], resolveMOS3Model('m', {}, 1, level), {});
    expect(() => device.setTemperature(value)).toThrow(InvalidCircuitError);
    expect(device.getTemperature()).toBe(27);
  });
});
