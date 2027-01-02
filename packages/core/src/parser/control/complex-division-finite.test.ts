import { describe, expect, it } from 'vitest';
import { complexVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

function quotient(re: number, im: number) {
  const a = complexVector('a', [re], [im]);
  return evaluateVectorExpression(parseVectorExpression('a/a'), {
    lookup: () => a, userFunction: () => undefined, degrees: () => false,
  });
}

describe('finite complex division', () => {
  it.each([1e200, 1e-200, 1e308])('divides a balanced %s complex value by itself', value => {
    const result = quotient(value, value);
    expect(result.re[0]).toBeCloseTo(1, 12);
    expect(result.im![0]).toBe(0);
  });
});
