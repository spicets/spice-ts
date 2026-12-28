import { describe, expect, it } from 'vitest';
import { meanAbsoluteDeviation as mad } from './mean-absolute-deviation.js';

describe('piecewise linear mean absolute deviation', () => {
  it('matches analytic ramp and asymmetric integrals', () => {
    for (const [x, y, expected] of [
      [[0, 1], [0, 1], 1 / 4],
      [[0, 1, 3], [0, 2, 2], 25 / 54],
      [[0, 1, 3], [7, 7, 7], 0],
    ] as [number[], number[], number][]) {
      expect(Math.abs(mad(x, y, x[0], x[x.length - 1]) - expected)).toBeLessThanOrEqual(1e-12);
    }
  });
  it('is invariant to subdivision, translation, sign and scale', () => {
    const x = [0, 0.125, 0.75, 1];
    for (const offset of [0, 1e6, -1e6]) for (const scale of [1, -2, 4]) {
      const value = mad(x, x.map(t => offset + scale * t), 0, 1);
      expect(Math.abs(value - Math.abs(scale) / 4)).toBeLessThanOrEqual(1e-12);
    }
    expect(mad([0, 1], [1e16, 1e16 + 2], 0.25, 0.75)).toBe(0.25);
    expect(mad([0, 1], [0, 1], 0.25, 0.75)).toBe(0.125);
  });
  it('handles finite extreme values and subnormal times', () => {
    expect(mad([0, 1], [-1e308, 1e308], 0, 1)).toBe(5e307);
    expect(mad([0, Number.MIN_VALUE], [0, 4], 0, Number.MIN_VALUE)).toBe(1);
    expect(mad([-1e308, 1e308], [0, 4], -1e308, 1e308)).toBe(1);
    expect(mad([0, 1], [0, 1e308], 0, 1e-200) / 2.5e107).toBeCloseTo(1, 12);
  });
});
