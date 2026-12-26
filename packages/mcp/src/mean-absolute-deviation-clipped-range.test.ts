import { describe, expect, it } from 'vitest';
import { measureResult } from './measure.js';

const spec = { kind: 'meanAbsoluteDeviation', analysis: 0, signal: 'v(x)' };
const measure = (timeS: number[], x: number[], from: number, to: number) => measureResult({
  status: 'complete' as const,
  analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x }, currentsA: {} }],
}, [{ ...spec, from, to }]).measurements[0];

describe('mean absolute deviation in clipped dynamic ranges', () => {
  it('preserves a representable affine deviation despite an extreme full span', () => {
    const result = measure([0, 1e308], [0, 1e308], 0, 1e-100);
    expect(result).toHaveProperty('unit', 'V');
    expect(Math.abs((result.value! - 2.5e-101) / 2.5e-101)).toBeLessThanOrEqual(1e-12);
  });
});
