import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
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

  it('preserves zero signs and existing nonfinite results', () => {
    expect(root(4, -0)).toEqual([2, 0]);
    expect(root(-4, -0)).toEqual([0, 2]);
    expect(root(-0, -0)).toEqual([0, 0]);
    expect(root(Infinity, 1)).toEqual([Infinity, NaN]);
    expect(root(-Infinity, 1)).toEqual([NaN, Infinity]);
    expect(root(NaN, 1)).toEqual([NaN, NaN]);
  });

  it('exports the small component through control let', async () => {
    const result = await simulate(`Complex sqrt near axis
V1 in 0 1
R1 in 0 1k
.control
op
let a = (1,1e-10)
let b = sqrt(a)
write near.raw b
.endc
.end`);
    const values = result.control!.files![0].contents.split('Values:\n')[1].trim().split(/\s+/).at(-1)!;
    const [re, im] = values.split(',').map(Number);
    expect(re).toBe(1);
    expect(im).toBeGreaterThan(0);
    expect(Math.abs(im - 5e-11)).toBeLessThan(5e-23);
  });

  it('exports the same ordinary control deck as ngspice-47', async () => {
    // Self-authored deck. ngspice -b writes b=(2,1) in ASCII raw output.
    const result = await simulate(`Complex sqrt ordinary
V1 in 0 dc 1 ac 1
R1 in 0 1k
.control
set filetype=ascii
op
let a = (3,4)
let b = sqrt(a)
write sqrt-3394.raw b
.endc
.end
`);
    const raw = result.control!.files![0].contents;
    expect(raw).toContain('Flags: complex');
    expect(raw).toMatch(/\tb\s+notype/);
    const values = raw.split('Values:\n')[1].trim().split('\n');
    const [re, im] = values[values.length - 1].trim().split(/\s+/).at(-1)!.split(',').map(Number);
    expect(re).toBeCloseTo(2, 14);
    expect(im).toBeCloseTo(1, 14);
  });
});
