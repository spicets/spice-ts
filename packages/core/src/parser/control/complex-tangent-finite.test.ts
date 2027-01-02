import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector } from './vector.js';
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

  it.each([[1, 0.5], [-1, 0.5], [1, -0.5], [-1, -0.5], [0.7, 19.9], [0.7, 20], [0.7, 21]])(
    'matches independent identities in all quadrants at (%s,%s)', (x, y) => {
      const den = Math.cos(2 * x) + Math.cosh(2 * y);
      const tan = evaluate('tan', x, y);
      expect(tan[0]).toBeCloseTo(Math.sin(2 * x) / den, 12);
      expect(tan[1]).toBeCloseTo(Math.sinh(2 * y) / den, 12);
      const tanh = evaluate('tanh', y, x);
      expect(tanh[0]).toBeCloseTo(Math.sinh(2 * y) / den, 12);
      expect(tanh[1]).toBeCloseTo(Math.sin(2 * x) / den, 12);
      const oppositeH = evaluate('tanh', -y, -x);
      const conjugateH = evaluate('tanh', y, -x);
      expect(oppositeH[0]).toBeCloseTo(-tanh[0], 12);
      expect(oppositeH[1]).toBeCloseTo(-tanh[1], 12);
      expect(conjugateH[0]).toBeCloseTo(tanh[0], 12);
      expect(conjugateH[1]).toBeCloseTo(-tanh[1], 12);
      const opposite = evaluate('tan', -x, -y);
      const conjugate = evaluate('tan', x, -y);
      expect(opposite[0]).toBeCloseTo(-tan[0], 12);
      expect(opposite[1]).toBeCloseTo(-tan[1], 12);
      expect(conjugate[0]).toBeCloseTo(tan[0], 12);
      expect(conjugate[1]).toBeCloseTo(-tan[1], 12);
    },
  );

  it('keeps scale, dimensions, and real-vector behavior', () => {
    const scale = realVector('time', [0, 1]);
    const input = complexVector('a', [1, 1], [1000, -1000], scale);
    input.dims = [2, 1];
    const env = { lookup: () => input, userFunction: () => undefined, degrees: () => false };
    const result = evaluateVectorExpression(parseVectorExpression('tan(a)'), env);
    expect(result.scale).toBe(scale);
    expect(result.dims).toEqual([2, 1]);
    expect(Array.from(result.im!)).toEqual([1, -1]);
    const real = realVector('a', [0, 1]);
    for (const name of ['tan', 'tanh'] as const) {
      const values = evaluateVectorExpression(parseVectorExpression(`${name}(a)`), { ...env, lookup: () => real });
      expect(values.im).toBeUndefined();
      expect(values.re[1]).toBe(Math[name](1));
    }
  });

  it('retains existing behavior at poles and nonfinite arguments', () => {
    expect(evaluate('tan', Math.PI / 2, 0)[0]).toBeCloseTo(Math.tan(Math.PI / 2), 0);
    expect(evaluate('tanh', 0, Math.PI / 2)[1]).toBeCloseTo(Math.tan(Math.PI / 2), 0);
    expect(evaluate('tan', Infinity, 1)).toEqual([NaN, NaN]);
    expect(evaluate('tanh', 1, Infinity)).toEqual([NaN, NaN]);
  });

  it('exports negative saturated values through control let', async () => {
    const result = await simulate(`Complex tangent negative saturation MIT
R1 x 0 1k
.control
set filetype=ascii
let a = (1,-1000)
let b = (-1000,1)
let p = tan(a)
let q = tanh(b)
write negative.raw p q
.endc
.end`);
    const raw = result.control!.files![0].contents;
    expect(raw).not.toMatch(/nan|inf/i);
    const values = raw.split('Values:\n')[1].trim().split('\n')
      .map(line => line.trim().split(/\s+/).at(-1)!.split(',').map(Number));
    expect(values).toEqual([[0, -1], [-1, 0]]);
  });

  it('exports saturated results and matches the ordinary native deck', async () => {
    // Self-authored deck, MIT. ngspice-47: b=(0.8068774,1.042831),
    // c=(0.8429662048457831,0.195577310065934); p=(0,nan), q=(nan,0).
    const result = await simulate(`Complex tangent self authored MIT
V1 in 0 1
R1 in 0 1k
.control
set filetype=ascii
op
let a = (1,0.5)
let b = tan(a)
let c = tanh(a)
let x = (1,1000)
let y = (1000,1)
let p = tan(x)
let q = tanh(y)
print b c p q
write t3402.raw b c p q
quit
.endc
.end
`);
    const files = result.control!.files!;
    expect(files.length).toBeGreaterThan(0);
    const raw = files[0].contents;
    expect(raw).not.toMatch(/nan|inf/i);
    expect(raw).toMatch(/\tb\s+notype/);
    expect(raw).toMatch(/\tc\s+notype/);
    expect(raw).toMatch(/\tp\s+notype/);
    expect(raw).toMatch(/\tq\s+notype/);
    const values = raw.split('Values:\n')[1].trim().split('\n')
      .map(line => line.trim().split(/\s+/).at(-1)!.split(',').map(Number));
    expect(values[0][0]).toBeCloseTo(0.8068774, 6);
    expect(values[0][1]).toBeCloseTo(1.042831, 6);
    expect(values[1][0]).toBeCloseTo(0.8429662048457831, 14);
    expect(values[1][1]).toBeCloseTo(0.195577310065934, 14);
    expect(values[2]).toEqual([0, 1]);
    expect(values[3]).toEqual([1, 0]);
  });
});
