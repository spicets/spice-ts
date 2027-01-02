import { describe, expect, it } from 'vitest';
import { complexVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

function evaluate(name: string, re: number, im: number) {
  const input = complexVector('a', [re], [im]);
  const result = evaluateVectorExpression(parseVectorExpression(`${name}(a)`), {
    lookup: () => input, userFunction: () => undefined, degrees: () => false,
  });
  return [result.re[0], result.im![0]];
}

describe('finite complex tangents', () => {
  it.each([['tan', 1, 1000, 0, 1], ['tan', 1, -1000, 0, -1],
    ['tanh', 1000, 1, 1, 0], ['tanh', -1000, 1, -1, 0]] as const)(
    '%s(%s, %s) reaches its finite limit', (name, re, im, expectedRe, expectedIm) => {
      const [x, y] = evaluate(name, re, im);
      expect(Math.abs(x - expectedRe)).toBeLessThan(1e-12);
      expect(Math.abs(y - expectedIm)).toBeLessThan(1e-12);
    },
  );
});
