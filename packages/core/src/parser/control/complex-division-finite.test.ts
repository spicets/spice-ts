import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

function evaluate(expression: string, a: ReturnType<typeof complexVector>, b = a) {
  return evaluateVectorExpression(parseVectorExpression(expression), {
    lookup: name => name === 'a' ? a : b, userFunction: () => undefined, degrees: () => false,
  });
}

function close(actual: number, expected: number) {
  expect(Number.isFinite(actual)).toBe(true);
  if (expected !== 0 && Math.abs(expected) < 1e-300) {
    expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-12);
  } else {
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 * Math.abs(expected) + 1e-300);
  }
}

describe('finite complex division', () => {
  it.each([1e200, 1e-200, 1e308])('divides a balanced %s complex value by itself', value => {
    const a = complexVector('a', [value], [value]);
    const result = evaluate('a/a', a);
    close(result.re[0], 1);
    close(result.im![0], 0);
  });

  it.each([
    [3, 4, 1, -2, -1, 2],
    [1e308, 1e308, 1e308, -1e308, 0, 1],
    [3e200, 4e200, 1e200, -2e200, -1, 2],
    [3e-200, 4e-200, 1e-200, -2e-200, -1, 2],
    [1e308, 1e-10, 1e308, 0, 1, 1e-318],
    [1e308, 1e-100, 1e-100, 0, Infinity, 1],
    [1e-200, 2e-200, 0, 1e-200, 2, -1],
    [1e-200, 2e-200, 1e-200, 0, 1, 2],
    [Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE, 1, 0],
    [1e308, 1e308, 1e-200, 1e-200, Infinity, 0],
  ])('divides (%s,%s) by (%s,%s)', (ar, ai, br, bi, re, im) => {
    const result = evaluate('a/b', complexVector('a', [ar], [ai]), complexVector('b', [br], [bi]));
    if (Number.isFinite(re)) close(result.re[0], re); else expect(result.re[0]).toBe(re);
    close(result.im![0], im);
  });

  it('uses the same safe division in complex tanh', () => {
    const result = evaluate('tanh(a)', complexVector('a', [400], [1]));
    close(result.re[0], 1);
    close(result.im![0], 0);
  });

  it('rejects a truly zero denominator', () => {
    expect(() => evaluate('a/b', complexVector('a', [1], [1]), complexVector('b', [0], [0]))).toThrow('divide by zero');
  });

  it('preserves vector broadcasting, dimensions and scale', () => {
    const scale = realVector('time', [0, 1]);
    const a = complexVector('a', [1e200, 3e200], [1e200, 4e200], scale);
    a.dims = [2, 1];
    const result = evaluate('a/b', a, complexVector('b', [1e200], [1e200]));
    expect(result.dims).toEqual([2, 1]);
    expect(result.scale).toBe(scale);
    close(result.re[0], 1); close(result.im![0], 0);
    close(result.re[1], 3.5); close(result.im![1], 0.5);
  });

  it('matches ngspice-47 on an ordinary self-authored control deck', async () => {
    const result = await simulate(`Complex division ordinary self-authored\nR1 x 0 1k\n.control\nlet a = (3,4)\nlet b = (1,-2)\nlet q = a/b\nlet qr = real(q)\nlet qi = imag(q)\necho quotient $&qr $&qi\nquit\n.endc\n.end\n`);
    expect(result.control!.output).toEqual(['quotient -1 2']);
  });

  it('prints the extreme self-quotient through the control interpreter', async () => {
    const result = await simulate(`Complex division\nR1 x 0 1k\n.control\nset filetype=ascii\nlet a = (1e200,1e200)\nlet q = a/a\nprint q\nwrite quotient.raw q\n.endc\n.end`);
    const raw = result.control!.files![0].contents;
    expect(raw).not.toMatch(/nan|inf/i);
    expect(raw).toContain('Values:\n0\t1,0');
  });
});
