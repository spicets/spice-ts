import { describe, expect, it } from 'vitest';
import { integratePowerLawInterval } from './noise.js';

describe('finite noise power-law interval integration', () => {
  it('integrates finite quadratic power at extreme frequencies', () => {
    const result = integratePowerLawInterval(1e200, 2e200, 4e-20, Math.log(1e-20), Math.log(4e-20));
    expect(Number.isFinite(result)).toBe(true);
    expect(Math.abs(result / ((7 / 3) * 1e180) - 1)).toBeLessThan(1e-10);
  });
});
