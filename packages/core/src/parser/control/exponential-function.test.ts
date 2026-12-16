import { describe, expect, it, vi } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression, UnsupportedExpressionFeature, type ExpressionEnvironment } from './vector-expression.js';

// Self-authored test decks, MIT licensed.
const deck = (script: string) => `exponential control\nV1 out 0 1\nR1 out 0 1k\n.control\n${script}\n.endc\n.op\n.print op v(out)\n.end`;

function evaluate(text: string, vector: ControlVector, random: ExpressionEnvironment['random']): ControlVector {
  return evaluateVectorExpression(parseVectorExpression(text), {
    lookup: () => vector, userFunction: () => undefined, degrees: () => false, random,
  });
}

describe('control exponential', () => {
  it('evaluates a zero vector through the public control interface', async () => {
    const result = await simulate(deck('setseed 7\nlet a=exponential(vector(6)*0)\necho $&a\nlet b=exponential(0)\necho $&b'));
    expect(result.control!.output[0].split(/\s+/).map(Number)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(Number(result.control!.output[1])).toBe(0);
  });

  it('preserves reshaped dimensions when indexing random results', async () => {
    const result = await simulate(deck('setseed 7\nlet x=unitvec(6)\nreshape x [2][3]\nlet y=exponential(x)\nlet z=y[1]\necho $&y\necho $&z'));
    const values = result.control!.output[0].split(/\s+/).map(Number);
    const row = result.control!.output[1].split(/\s+/).map(Number);
    expect(values).toHaveLength(6);
    expect(row).toEqual(values.slice(3));
  });

  it('draws once per mean, even zero, preserving scale and signed fractional means', () => {
    const scale = realVector('time', [1, 2, 3, 4]);
    const input = realVector('x', [0, 2, -3, 0.5], scale);
    const draws = [-0.5, 0, 0.5, -0.75];
    const random = vi.fn(() => draws.shift()!);
    const result = evaluate('ExPoNeNtIaL(x)', input, random);
    expect(Array.from(result.re)).toEqual([0, -Math.log(0.5) * 2, -Math.log(0.75) * -3, -Math.log(0.125) * 0.5]);
    expect(result.scale).toBe(scale);
    expect(result.im).toBeUndefined();
    expect(random.mock.calls).toEqual([[false, false], [false, false], [false, false], [false, false]]);
  });

  it('preserves scalar shape and IEEE endpoint behavior without retrying', () => {
    const random = vi.fn().mockReturnValueOnce(-1).mockReturnValueOnce(1).mockReturnValueOnce(-1);
    expect(evaluate('exponential(x)', realVector('x', [2]), random).re[0]).toBe(Infinity);
    expect(evaluate('exponential(x)', realVector('x', [-2]), random).re[0]).toBe(0);
    expect(evaluate('exponential(x)', realVector('x', [0]), random).re[0]).toBeNaN();
    expect(random).toHaveBeenCalledTimes(3);
  });

  it('explicitly rejects complex vectors without consuming draws', () => {
    const random = vi.fn(() => 0);
    expect(() => evaluate('exponential(x)', complexVector('x', [1], [2]), random)).toThrow(UnsupportedExpressionFeature);
    expect(random).not.toHaveBeenCalled();
  });

  it('replays seeded vectors and diverges with a different seed', async () => {
    const sample = async (seed: number) => (await simulate(deck(`setseed ${seed}\nlet a=exponential(unitvec(32))\necho $&a`))).control!.output[0];
    const first = await sample(7);
    expect(await sample(7)).toBe(first);
    expect(await sample(8)).not.toBe(first);
    const values = first.split(/\s+/).map(Number);
    expect(values).toHaveLength(32);
    expect(values.every(value => Number.isFinite(value) && value >= 0)).toBe(true);
  });
});
