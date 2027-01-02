import { describe, expect, it } from 'vitest';
import { integratePowerLawInterval } from './noise.js';

describe('finite noise power-law interval integration', () => {
  it('integrates finite quadratic power at extreme frequencies', () => {
    const result = integratePowerLawInterval(1e200, 2e200, 4e-20, Math.log(1e-20), Math.log(4e-20));
    expect(Number.isFinite(result)).toBe(true);
    expect(Math.abs(result / ((7 / 3) * 1e180) - 1)).toBeLessThan(1e-10);
  });

  it.each([1e-200, 1e200])('integrates a quadratic at scale %s', start => {
    const result = integratePowerLawInterval(start, 2 * start, 4e-20, Math.log(1e-20), Math.log(4e-20));
    const expected = (7 / 3) * start * 1e-20;
    expect(Math.abs(result / expected - 1)).toBeLessThan(1e-10);
  });

  it('preserves accuracy when the power-law coefficient is subnormal', () => {
    const density = 1e-38 * 1.01 ** 142;
    const result = integratePowerLawInterval(100, 101, density, Math.log(1e-38), Math.log(density));
    const expected = density * 101 / 143 * (1 - 1.01 ** -143);
    expect(Math.abs(result / expected - 1)).toBeLessThan(1e-10);
  });

  it('keeps a near-maximum narrow-interval integral finite', () => {
    const result = integratePowerLawInterval(
      1e250, 1.0000000000999999e250, 1.797694376678986e68,
      157.16229126564625, 157.16229126559625,
    );
    const expected = 1.7976931348622667e308;
    expect(Number.isFinite(result)).toBe(true);
    expect(Math.abs(result / expected - 1)).toBeLessThan(1e-12);
  });

  it('still overflows when the narrow-interval integral exceeds MAX_VALUE', () => {
    const result = integratePowerLawInterval(
      1e250, 1.0000000000999999e250, 2 * 1.797694376678986e68,
      157.16229126564625 + Math.LN2, 157.16229126559625 + Math.LN2,
    );
    expect(result).toBe(Infinity);
  });

  it('integrates inverse-frequency power at extreme scale', () => {
    const result = integratePowerLawInterval(1e200, 2e200, 1e-20, Math.log(2e-20), Math.log(1e-20));
    expect(Math.abs(result / (2e180 * Math.log(2)) - 1)).toBeLessThan(1e-10);
  });

  it('retains the flat, signed and zero-density limit', () => {
    for (const density of [1e-20, 0, -1e-20]) {
      expect(integratePowerLawInterval(1e200, 2e200, density, Math.log(1e-20), Math.log(1e-20)))
        .toBe(density * 1e200);
    }
  });

  it('integrates close quadratic endpoints without cancellation', () => {
    const start = 1e200;
    const end = start * (1 + 1e-8);
    const ratio = end / start;
    const result = integratePowerLawInterval(start, end, ratio * ratio * 1e-20,
      Math.log(1e-20), Math.log(ratio * ratio * 1e-20));
    const expected = 1e-20 * (end - start) * (1 + ratio + ratio * ratio) / 3;
    expect(Math.abs(result / expected - 1)).toBeLessThan(1e-10);
  });
});
