import { describe, expect, it } from 'vitest';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

function stddev(vector: ControlVector): number {
  return evaluateVectorExpression(parseVectorExpression('stddev(v)'), {
    lookup: () => vector, userFunction: () => undefined, degrees: () => false, scale: () => undefined,
  }).re[0];
}

describe('finite sample standard deviations', () => {
  it.each([1e200, 1e-200])('preserves real deviations at scale %s', magnitude => {
    const result = stddev(realVector('v', [magnitude, -magnitude]));
    expect(Math.abs(result / (Math.SQRT2 * magnitude) - 1)).toBeLessThan(1e-14);
  });

  it('includes independent complex components in the sample norm', () => {
    const result = stddev(complexVector('v', [3e200, -3e200], [4e200, -4e200]));
    expect(Math.abs(result / (Math.SQRT2 * 5e200) - 1)).toBeLessThan(1e-14);
  });

  it('preserves ordinary, constant, singleton and empty behavior', () => {
    expect(stddev(realVector('v', [1, 2, 3]))).toBe(1);
    expect(stddev(realVector('v', [4, 4]))).toBe(0);
    expect(Number.isNaN(stddev(realVector('v', [4])))).toBe(true);
    expect(() => stddev(realVector('v', []))).toThrow('at least one');
  });
});
