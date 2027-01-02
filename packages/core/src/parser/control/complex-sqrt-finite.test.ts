import { describe, expect, it } from 'vitest';
import { complexVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

function root(re: number, im: number) {
  const a = complexVector('a', [re], [im]);
  const result = evaluateVectorExpression(parseVectorExpression('sqrt(a)'), {
    lookup: () => a, userFunction: () => undefined, degrees: () => false,
  });
  return [result.re[0], result.im![0]];
}

function reference(re: number, im: number) {
  const scale = Math.max(Math.abs(re), Math.abs(im));
  if (scale === 0) return [0, 0];
  const magnitude = Math.sqrt(scale) * Math.sqrt(Math.hypot(re / scale, im / scale));
  const angle = Math.atan2(Math.abs(im), Math.abs(re)) / 2;
  const sign = im < 0 ? -1 : 1;
  return re >= 0
    ? [magnitude * Math.cos(angle), sign * magnitude * Math.sin(angle)]
    : [magnitude * Math.sin(angle), sign * magnitude * Math.cos(angle)];
}

describe('finite complex square roots', () => {
  it.each([
    [1, 1e-10], [1, -1e-10], [-1, 1e-10], [-1, -1e-10],
    [1e308, 1e308], [1e308, -1e308], [-1e308, 1e308], [-1e308, -1e308],
    [1e-300, 1e-300], [-1e-300, -1e-300], [3, 4], [3, -4],
    [0, 0], [4, 0], [-4, 0], [0, 4], [0, -4],
  ])('computes sqrt(%s + j%s) and squares back', (re, im) => {
    const [x, y] = root(re, im);
    const expected = reference(re, im);
    for (const [actual, target] of [[x, expected[0]], [y, expected[1]]]) {
      expect(Math.abs(actual - target)).toBeLessThanOrEqual(1e-12 * Math.abs(target) + 1e-300);
    }
    if (Math.abs(re) === 1 && Math.abs(im) === 1e-10) {
      expect(re > 0 ? y : x).not.toBe(0);
    }
    const scale = Math.max(Math.abs(re), Math.abs(im));
    if (scale !== 0) {
      const a = x / Math.sqrt(scale), b = y / Math.sqrt(scale);
      expect(Math.hypot(a * a - b * b - re / scale, 2 * a * b - im / scale)).toBeLessThanOrEqual(1e-12);
    }
  });
});
