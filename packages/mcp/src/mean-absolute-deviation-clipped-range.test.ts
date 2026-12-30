import { describe, expect, it } from 'vitest';
import { measureResult } from './measure.js';

const spec = { kind: 'meanAbsoluteDeviation', analysis: 0, signal: 'v(x)' };
const measure = (timeS: number[], x: number[], from: number, to: number) => {
  const result = measureResult({
    status: 'complete' as const,
    analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x }, currentsA: {} }],
  }, [{ ...spec, from, to }]).measurements[0];
  if ('error' in result) throw new Error(JSON.stringify(result.error));
  return result;
};

describe('mean absolute deviation in clipped dynamic ranges', () => {
  it('preserves a subnormal deviation through clipped interpolation', () => {
    expect(measure([0, 1], [0, 3 * Number.MIN_VALUE], 0, 0.75)).toEqual({ value: Number.MIN_VALUE, unit: 'V' });
  });
  it('preserves a representable affine deviation despite an extreme full span', () => {
    const result = measure([0, 1e308], [0, 1e308], 0, 1e-100);
    expect(result).toHaveProperty('unit', 'V');
    expect(Math.abs((result.value! - 2.5e-101) / 2.5e-101)).toBeLessThanOrEqual(1e-12);
  });
  it('retains precision when the interpolation fraction is subnormal', () => {
    const result = measure([0, 1e308], [0, 1e308], 0, 1e-12);
    expect(Math.abs((result.value - 2.5e-13) / 2.5e-13)).toBeLessThanOrEqual(1e-12);
  });
  it('preserves a representable deviation when the segment slope overflows', () => {
    const result = measure([0, 1e-10], [0, 1e308], 0, Number.MIN_VALUE);
    expect(Math.abs((result.value - 1.2351641146031164e-6) / 1.2351641146031164e-6)).toBeLessThanOrEqual(1e-12);
  });
  it('handles signs, offsets, clipping and nonuniform subdivisions', () => {
    for (const sign of [1, -1]) {
      for (const offset of [0, 2e-100, -2e-100]) {
        const x = [0, 3e-101, 8e-101, 1e308];
        const y = x.map(t => offset + sign * t);
        const result = measure(x, y, 1e-101, 9e-101);
        expect(Math.abs((result.value! - 2e-101) / 2e-101)).toBeLessThanOrEqual(1e-12);
      }
    }
    expect(measure([0, 1e308], [7, 7], 0, 1e-100).value).toBe(0);
  });
  it('preserves finite large-span and overflowing-difference controls', () => {
    expect(measure([0, 1], [-1e308, 1e308], 0, 1).value! / 5e307).toBeCloseTo(1, 12);
    expect(measure([-1e308, 1e308], [0, 4], -1e308, 1e308).value).toBe(1);
    expect(measure([0, 1e308], [0, 1e308], 0, 1e308).value! / 2.5e307).toBeCloseTo(1, 12);
  });
});
