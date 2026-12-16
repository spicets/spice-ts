import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, ExpressionError, parseVectorExpression } from './vector-expression.js';

// MIT deck, ngspice-47 -b fixtures/vector-builtins-parity.cir, numdgt=15.
const oracle = [[0, 1, 2, 3], [0, 0, 0, 0], [1, 4, 8, 5], [1, 4, 8, 5], [2, 4, 4, 2], [0, 0, 1, 1]];
function evaluate(expression: string, value: ControlVector = realVector('v', [1])): ControlVector {
  return evaluateVectorExpression(parseVectorExpression(expression), {
    lookup: () => value, userFunction: () => undefined, degrees: () => false,
  });
}

describe('ngspice generic vector builtins', () => {
  it('matches each printed component of the identical ngspice deck', async () => {
    const deck = readFileSync(new URL('./fixtures/vector-builtins-parity.cir', import.meta.url), 'utf8');
    const result = await simulate(deck);
    expect(result.control!.output).toHaveLength(oracle.length);
    result.control!.output.forEach((line, i) => {
      const values = line.trim().split(/\s+/).map(Number);
      expect(values).toHaveLength(oracle[i].length);
      values.forEach((value, j) => expect(Math.abs(value - oracle[i][j])).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(oracle[i][j])));
    });
  });
  it('matches ngspice boundary and multidimensional row values through simulate', async () => {
    const deck = readFileSync(new URL('./fixtures/vector-builtins-boundaries.cir', import.meta.url), 'utf8');
    const result = await simulate(deck);
    expect(result.control!.output.slice(0, 7)).toEqual(['0 1 2', '0', '0 1 2 3 4', '12 16 9', '1 1 1', '1 1', '0']);
  });
  it('preserves compatible cvector dimensions and scalar behavior in the ngspice deck', async () => {
    const deck = readFileSync(new URL('./fixtures/cvector-dimensions.cir', import.meta.url), 'utf8');
    const result = await simulate(deck);
    expect(result.control!.output.filter(line => /^\d/.test(line))).toEqual(['3 4 5', '0 1 2']);
    const input = { ...realVector('v', [6, 7, 8, 9, 10, 11]), dims: [2, 3] };
    const shaped = evaluate('cvector(v)', input);
    expect(shaped.dims).toEqual([2, 3]);
    expect(shaped.dims).not.toBe(input.dims);
    expect(evaluate('cvector(v)', { ...input, re: Float64Array.from([4, 5, 6, 7, 8, 9]) }).dims).toBeUndefined();
    expect(evaluate('cvector(3)').dims).toBeUndefined();
  });
  it('retains the input scale and independent dimensions for vecd and pos', () => {
    const scale = realVector('time', [0, 1, 2, 3, 4, 5]);
    const input = { ...complexVector('v', [-2, -1, 0, 1, 2, 3], [9, 8, 7, 6, 5, 4], scale), dims: [2, 3] };
    for (const expression of ['vecd(v)', 'pos(v)']) {
      const result = evaluate(expression, input);
      expect(result.scale).toBe(scale);
      expect(result.dims).toEqual([2, 3]);
      expect(result.dims).not.toBe(input.dims);
    }
    expect(Array.from(evaluate('pos(v)', input).re)).toEqual([0, 0, 0, 1, 1, 1]);
  });
  it('handles two-point and nested vectors and rejects empty vecd', () => {
    expect(Array.from(evaluate('vecd(v)', realVector('v', [3, 8])).re)).toEqual([5, 5]);
    expect(Array.from(evaluate('pos(vecd(vector(4)^2)-4)').re)).toEqual([0, 0, 1, 1]);
    expect(() => evaluate('vecd(v)', realVector('v', []))).toThrow(ExpressionError);
    // cx_d accesses memory outside a singleton; deterministic rejection avoids undefined behavior.
    expect(() => evaluate('vecd(v)', realVector('v', [7]))).toThrow(ExpressionError);
    expect(Array.from(evaluate('pos(v)', complexVector('v', [0], [5])).re)).toEqual([0]);
  });
  it('constructs complex vectors using magnitude and validates counts', () => {
    expect(Array.from(evaluate('cvector(-3.9)').re)).toEqual([0, 1, 2]);
    expect(Array.from(evaluate('cvector(0)').re)).toEqual([0]);
    expect(Array.from(evaluate('cvector((3,4))').im!)).toEqual([0, 0, 0, 0, 0]);
    expect(() => evaluate('cvector(v)', realVector('v', [Infinity]))).toThrow(ExpressionError);
  });
});
