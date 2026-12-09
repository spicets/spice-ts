import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression, type ExpressionEnvironment, UnsupportedExpressionFeature } from './vector-expression.js';

const deck = (script: string) => `rnd fixture\nV1 out 0 1\nR1 out 0 1k\n.control\n${script}\n.endc\n.end`;

describe('control rnd()', () => {
  it('executes the self-authored MIT licensed ngspice-47 comparison deck', async () => {
    const result = await simulate(deck('setseed 7\nop\nlet a=vector(6)*0-1\nlet b=RnD(a)\nprint b\necho VALUES $&b'));
    expect(result.control!.output).toEqual(['VALUES 0 0 0 0 0 0']);
  });

  it('floors signed bounds, draws once for every nonzero bound, and preserves shape', () => {
    const scale = realVector('time', [0, 1, 2, 3, 4, 5, 6, 7]);
    const input = realVector('x', [0, 1, -1, 2, -2, 1.9, -1.1, 0.9], scale);
    input.dims = [2, 4];
    const calls: boolean[][] = [];
    const draws = [-1, 0.9, 0.9, -1, 0, 0.9];
    const env: ExpressionEnvironment = {
      lookup: () => input, userFunction: () => undefined, degrees: () => false,
      random: (gaussian, complex) => { calls.push([gaussian, complex]); return draws[calls.length - 1]; },
    };
    const result = evaluateVectorExpression(parseVectorExpression('RnD(x)'), env);
    expect([...result.re]).toEqual([0, 0, 0, 1, 0, 0, 1, 0]);
    expect(calls).toEqual(Array.from({ length: 6 }, () => [false, false]));
    expect(result.scale).toBe(scale);
    expect(result.dims).toEqual([2, 4]);
    expect(result.dims).not.toBe(input.dims);
    expect([...evaluateVectorExpression(parseVectorExpression('rnd(0)'), env).re]).toEqual([0]);
    expect(calls).toHaveLength(6);
  });

  it('rejects unsupported complex and unsafe bounds and missing RNG', () => {
    const env: ExpressionEnvironment = { lookup: () => complexVector('x', [2], [3]), userFunction: () => undefined, degrees: () => false };
    expect(() => evaluateVectorExpression(parseVectorExpression('rnd(x)'), env)).toThrow(UnsupportedExpressionFeature);
    expect(() => evaluateVectorExpression(parseVectorExpression('rnd(1)'), env)).toThrow(/random context/);
    for (const value of [Infinity, NaN, 2147483648, -2147483649]) {
      expect(() => evaluateVectorExpression(parseVectorExpression('rnd(x)'), { ...env, lookup: () => realVector('x', [value]), random: () => 0 })).toThrow(/finite 32-bit/);
    }
  });

  it('replays seeds and respects bounds without claiming cross-RNG sequence parity', async () => {
    const run = async (seed: number) => (await simulate(deck(`setseed ${seed}\nlet a=unitvec(128)*7\nlet b=rnd(a)\necho $&b`))).control!.output[0].split(' ').map(Number);
    const first = await run(7);
    expect(await run(7)).toEqual(first);
    expect(await run(8)).not.toEqual(first);
    expect(first).toHaveLength(128);
    expect(first.every(n => Number.isInteger(n) && n >= 0 && n < 7)).toBe(true);
  });
});
