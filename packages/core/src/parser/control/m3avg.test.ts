import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, ExpressionError, parseVectorExpression } from './vector-expression.js';

// Reference: ngspice-47 -b fixtures/m3avg-{real,complex,transient}.cir,
// numdgt=15. Fixtures are authored for this test and licensed MIT.
const references = {
  real: [[0, 1.5, 4.5, 9.5, 16]],
  complex: [[0, 1.5, 4.5, 9.5, 16], [0, 5, 7, 9, 11]],
};
function evaluate(v: ControlVector, expression = 'm3avg(v)'): ControlVector {
  return evaluateVectorExpression(parseVectorExpression(expression), {
    lookup: () => v, userFunction: () => undefined, degrees: () => false,
  });
}
function matches(actual: ArrayLike<number>, expected: readonly number[]): void {
  expect(actual.length).toBe(expected.length);
  expected.forEach((value, i) => expect(Math.abs(actual[i] - value)).toBeLessThanOrEqual(1e-14 + 1e-12 * Math.abs(value)));
}
function deck(name: string): string {
  return readFileSync(new URL(`./fixtures/m3avg-${name}.cir`, import.meta.url), 'utf8');
}

describe('m3avg', () => {
  it('uses the ngspice weighted three-point smoother without mutating its input', () => {
    const source = realVector('v', [0, 1, 4, 9, 16]);
    const result = evaluate(source);
    matches(result.re, [0, 1.5, 4.5, 9.5, 16]);
    matches(source.re, [0, 1, 4, 9, 16]);
  });

  it.each([
    [[7], [7]], [[7, 3], [7, 3]], [[7, 3, 5], [7, 4.5, 5]],
    [[4, 4, 4, 4], [4, 4, 4, 4]],
  ])('handles short and constant real vectors %j', (input, expected) => {
    matches(evaluate(realVector('v', input)).re, expected);
  });

  it('preserves nonuniform scale, dimensions, and complex source data', () => {
    const scale = realVector('time', [0, 0.1, 0.4, 0.9, 1.5, 3]);
    const source = complexVector('v', [0, 1, 4, 9, 16, 25], [3, 5, 7, 9, 11, 13], scale);
    source.dims = [2, 3];
    const result = evaluate(source);
    matches(result.re, [0, 1.5, 4.5, 9.5, 16.5, 25]);
    matches(result.im!, [0, 5, 7, 9, 11, 13]);
    matches(source.im!, [3, 5, 7, 9, 11, 13]);
    expect(result.scale).toBe(scale);
    expect(result.dims).toEqual([2, 3]);
    expect(result.dims).not.toBe(source.dims);
  });

  it.each([
    [[2], [4], [4]], [[2, 3], [4, 5], [0, 5]], [[2, 3, 4], [4, 8, 12], [0, 8, 12]],
  ])('matches complex short-vector endpoint behavior', (re, im, expected) => {
    matches(evaluate(complexVector('v', re, im)).im!, expected);
  });

  it('rejects empty vectors and invalid arity with typed expression errors', () => {
    expect(() => evaluate(realVector('v', []))).toThrow(ExpressionError);
    expect(() => evaluate(realVector('v', [1]), 'm3avg()')).toThrow(ExpressionError);
  });

  it.each(['real', 'complex'] as const)('matches every printed ngspice-47 sample on the identical %s deck', async name => {
    const result = await simulate(deck(name));
    const output = result.control!.output.map(line => line.trim().split(/\s+/).map(Number));
    expect(output).toHaveLength(references[name].length);
    references[name].forEach((expected, i) => matches(output[i], expected));
  });

  it('smooths an actual transient waveform through the public control interface', async () => {
    const result = await simulate(deck('transient'));
    const output = result.control!.output[0].trim().split(/\s+/).map(Number);
    expect(result.control!.runs).toHaveLength(1);
    matches(output, new Array<number>(59).fill(2));
  });
});
