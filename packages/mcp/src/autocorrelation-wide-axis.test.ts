import { describe, expect, it } from 'vitest';
import { measureResult } from './measure.js';

const trace = (timeS: number[], x: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x }, currentsA: {} }] });
const spec = { kind: 'autocorrelation', analysis: 0, signal: 'v(x)', lag: 0 };

describe('autocorrelation on wide finite time axes', () => {
  it('correlates an affine trace with a positive lag across an overflowing span', () => {
    const result = measureResult(trace([-1e308, 0, 1e308], [-1, 0, 1]), [{ ...spec, lag: 1e307 }]).measurements[0];
    expect(result).toHaveProperty('value');
    if ('value' in result) expect(Math.abs(result.value - 1)).toBeLessThan(1e-12);
  });
  it('handles scaled and translated nonuniform affine traces, clipping, and zero lag', () => {
    const cases = [
      { t: [-1e308, -6e307, 2e307, 1e308], x: [-2, -1.2, 0.4, 2], lag: 2e307, from: -9e307, to: 9e307 },
      { t: [-8e307, 0, 8e307, 1.6e308], x: [-1, 0, 1, 2], lag: 0, from: -7e307, to: 1.5e308 },
      { t: [-1e308, 1e308], x: [-1, 1], lag: 1e307, from: -3e307, to: 4e307 },
    ];
    for (const { t, x, ...options } of cases) {
      const result = measureResult(trace(t, x), [{ ...spec, ...options }]).measurements[0];
      expect(result).toHaveProperty('value');
      if ('value' in result) expect(Math.abs(result.value - 1)).toBeLessThan(1e-12);
    }
  });
  it('matches exact segment integrals for a wide triangular trace', () => {
    // On the overlap, both means are 7/12, both variances 11/144, covariance -1/48.
    const result = measureResult(trace([-1e308, 0, 1e308], [0, 1, 0]), [{ ...spec, lag: 5e307 }]).measurements[0];
    expect(result).toHaveProperty('value');
    if ('value' in result) expect(Math.abs(result.value - (-3 / 11))).toBeLessThan(1e-12);
  });
  it('preserves structured errors for constants, malformed axes and absent overlap', () => {
    for (const [t, x, lag] of [
      [[-1e308, 0, 1e308], [2, 2, 2], 0],
      [[-1e308, 0, 0, 1e308], [0, 1, 2, 3], 0],
      [[-1e308, 0, 1e308], [-1, 0, 1], Infinity],
      [[0, 1, 2], [0, 1, 2], 2],
    ] as [number[], number[], number][]) {
      expect(measureResult(trace(t, x), [{ ...spec, lag }]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    }
  });
});
