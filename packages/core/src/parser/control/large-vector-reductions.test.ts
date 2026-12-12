import { describe, expect, it } from 'vitest';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, ExpressionError, parseVectorExpression } from './vector-expression.js';

function evaluate(name: string, value: ControlVector): ControlVector {
  return evaluateVectorExpression(parseVectorExpression(`${name}(v)`), {
    lookup: () => value, userFunction: () => undefined, degrees: () => false,
  });
}

const size = 250_000;

describe('large waveform reductions', () => {
  for (const [name, expected] of [['vecmin', -8], ['vecmax', -2]] as const) {
    it(`${name} reduces a large negative real vector`, () => {
      const re = new Float64Array(size).fill(-2);
      re[123] = -8;
      expect(evaluate(name, realVector('v', re)).re[0]).toBe(expected);
    });
  }
  for (const [name, expected] of [['vecmin', 0], ['vecmax', 10]] as const) {
    it(`${name} reduces magnitudes of a large complex vector`, () => {
      const re = new Float64Array(size).fill(3);
      const im = new Float64Array(size).fill(4);
      re[17] = 0; im[17] = 0;
      re[123] = -6; im[123] = 8;
      expect(evaluate(name, complexVector('v', re, im)).re[0]).toBe(expected);
    });
  }
  it('normalizes a large real vector', () => {
    const re = new Float64Array(size).fill(-2);
    re[17] = 0; re[123] = -8;
    const result = evaluate('norm', realVector('v', re));
    expect([result.re[0], result.re[17], result.re[123], result.re[size - 1]]).toEqual([-0.25, 0, -1, -0.25]);
  });
  for (const magnitude of [1e200, 1e-200]) {
    it(`normalizes a large real waveform at magnitude ${magnitude}`, () => {
      const re = new Float64Array(size).fill(magnitude);
      const real = evaluate('norm', realVector('v', re));
      expect([real.re[0], real.re[size - 1]]).toEqual([1, 1]);
    });
    it(`normalizes a large complex waveform at magnitude ${magnitude}`, () => {
      const re = new Float64Array(size).fill(magnitude);
      const im = new Float64Array(size).fill(-magnitude);
      const complex = evaluate('norm', complexVector('v', re, im));
      expect(complex.re[0]).toBeCloseTo(Math.SQRT1_2, 14);
      expect(complex.im![size - 1]).toBeCloseTo(-Math.SQRT1_2, 14);
    });
  }
  it('normalizes both components of a large complex vector', () => {
    const re = new Float64Array(size).fill(3);
    const im = new Float64Array(size).fill(4);
    re[17] = 0; im[17] = 0;
    re[123] = -6; im[123] = 8;
    const result = evaluate('norm', complexVector('v', re, im));
    expect([result.re[0], result.im![0], result.re[17], result.im![17], result.re[123], result.im![123]]).toEqual([0.3, 0.4, 0, 0, -0.6, 0.8]);
  });
  it('matches finite ngspice-47 real reductions and complex normalization from a small deck', () => {
    // Deck: r=vector(4)*2-8; z=(vector(4)*3,vector(4)*4).
    const r = realVector('v', [-8, -6, -4, -2]);
    const z = complexVector('v', [0, 3, 6, 9], [0, 4, 8, 12]);
    expect(evaluate('vecmin', r).re[0]).toBe(-8);
    expect(evaluate('vecmax', r).re[0]).toBe(-2);
    expect(Array.from(evaluate('norm', r).re)).toEqual([-1, -0.75, -0.5, -0.25]);
    const normalized = evaluate('norm', z);
    const expectedRe = [0, 0.2, 0.4, 0.6];
    const expectedIm = [0, 4 / 15, 8 / 15, 0.8];
    for (let i = 0; i < 4; i++) {
      expect(normalized.re[i]).toBeCloseTo(expectedRe[i], 14);
      expect(normalized.im![i]).toBeCloseTo(expectedIm[i], 14);
    }
    // Existing spice-ts semantics differ: ngspice returns the selected complex
    // element, whereas these functions return its magnitude as a real scalar.
    expect(evaluate('vecmin', z).re[0]).toBe(0);
    expect(evaluate('vecmax', z).re[0]).toBe(15);
  });
  it('preserves singleton, signed zero, nonfinite and structured error semantics', () => {
    expect(evaluate('vecmin', realVector('v', [-0, 0])).re[0]).toBe(-0);
    expect(evaluate('vecmax', realVector('v', [-0, 0])).re[0]).toBe(0);
    expect(evaluate('vecmax', realVector('v', [NaN, Infinity])).re[0]).toBeNaN();
    expect(evaluate('vecmin', realVector('v', [Infinity, -Infinity])).re[0]).toBe(-Infinity);
    expect(evaluate('vecmax', realVector('v', [-7])).re[0]).toBe(-7);
    expect(evaluate('norm', realVector('v', [-7])).re[0]).toBe(-1);
    for (const name of ['vecmin', 'vecmax']) {
      expect(() => evaluate(name, realVector('v', []))).toThrow(new ExpressionError(`${name}() of an empty vector`));
    }
    expect(() => evaluate('norm', realVector('v', [0, -0]))).toThrow(new ExpressionError('norm() of a zero vector'));
  });
});
