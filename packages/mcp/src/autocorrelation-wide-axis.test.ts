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
});
