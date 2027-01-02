import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { realVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

// Self-authored analytic fixtures for #3416, MIT licensed.
function integrate(values: number[], coordinates: number[]) {
  const scale = realVector('time', coordinates);
  const vector = realVector('v', values, scale);
  return { scale, result: evaluateVectorExpression(parseVectorExpression('integ(v)'), {
    lookup: () => vector, userFunction: () => undefined, degrees: () => false,
  }) };
}

describe('finite cumulative integration', () => {
  it('integrates extreme finite constants without overflowing their sum', () => {
    for (const sign of [1, -1]) {
      const { scale, result } = integrate([sign * 1e308, sign * 1e308], [0, 1e-308]);
      expect(result.scale).toBe(scale);
      expect(Object.is(result.re[0], 0)).toBe(true);
      expect(Math.abs(result.re[1] - sign)).toBeLessThan(1e-12);
    }
  });

  it('integrates an extreme constant in a supported control deck', async () => {
    const result = await simulate(`Finite integration
V1 1 0 1
R1 1 0 1k
.control
let x = vector(2)
let x[0] = 0
let x[1] = 1e-308
setscale x
let v = vector(2) + 1e308
let area = integ(v)
echo $&area
.endc
.end
`);
    const values = result.control!.output[0].trim().split(/\s+/).map(Number);
    expect(values[0]).toBe(0);
    expect(Math.abs(values[1] - 1)).toBeLessThan(1e-12);
  });

  it('avoids overflow in the product and preserves subnormal endpoint contributions', () => {
    const large = integrate([5e307, 5e307], [0, 2]).result;
    expect(Math.abs(large.re[1] / 1e308 - 1)).toBeLessThan(1e-12);
    const tiny = integrate([Number.MIN_VALUE, Number.MIN_VALUE], [0, 1e308]).result;
    expect(tiny.re[1]).toBe(Number.MIN_VALUE * 1e308);
  });

  it('retains nonuniform cumulative integration', () => {
    const { result } = integrate([1, 3, 5], [0, 1, 3]);
    expect(Array.from(result.re)).toEqual([0, 2, 10]);
  });
});
