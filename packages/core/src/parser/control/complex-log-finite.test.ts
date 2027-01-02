import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

// Self-authored test decks and analytic references, MIT licensed.
function evaluate(expression: string, value: ControlVector): ControlVector {
  return evaluateVectorExpression(parseVectorExpression(expression), {
    lookup: () => value, userFunction: () => undefined, degrees: () => false,
  });
}

// Independent scaled reference: log(max) + log1p((min/max)^2)/2.
function reference(re: number, im: number): number {
  const max = Math.max(Math.abs(re), Math.abs(im));
  const min = Math.min(Math.abs(re), Math.abs(im));
  return Math.log(max) + Math.log1p((min / max) ** 2) / 2;
}

describe('finite complex logarithms', () => {
  const cases = [
    [1.7e308, 1.7e308], [1.7e308, -1.7e308], [-1.7e308, 1.7e308], [-1.7e308, -1.7e308],
    [Number.MAX_VALUE, 0], [-Number.MAX_VALUE, -0], [0, Number.MAX_VALUE], [0, -Number.MAX_VALUE],
    [3, 4], [-3, -4], [Number.MIN_VALUE, 0], [Number.MIN_VALUE, Number.MIN_VALUE],
  ];
  it.each(['ln', 'log', 'log10'])('%s keeps finite logarithmic magnitudes and branches', name => {
    for (const [re, im] of cases) {
      const result = evaluate(`${name}(z)`, complexVector('z', [re], [im]));
      const expected = reference(re, im) / (name === 'log10' ? Math.LN10 : 1);
      expect(Math.abs(result.re[0] - expected), `${name} (${re},${im})`).toBeLessThanOrEqual(2e-12);
      expect(Math.abs(result.im![0] - Math.atan2(im, re))).toBeLessThanOrEqual(1e-14);
    }
  });
  it('keeps zero clamp, real errors, nonfinite behavior and metadata', () => {
    const scale = realVector('frequency', [1, 2]);
    const z = complexVector('z', [0, 3], [0, 4], scale);
    z.dims = [2, 1];
    for (const name of ['ln', 'log', 'log10']) {
      const result = evaluate(`${name}(z)`, z);
      expect(result.scale).toBe(scale);
      expect(result.dims).toEqual([2, 1]);
      expect(result.re[0]).toBe(-(name === 'log10' ? Math.log10 : Math.log)(3.4028234663852886e38));
      expect(result.im![0]).toBe(0);
      expect(() => evaluate(`${name}(z)`, realVector('z', [-1]))).toThrow('argument out of range');
      expect(evaluate(`${name}(z)`, complexVector('z', [Infinity], [1])).re[0]).toBe(Infinity);
      expect(evaluate(`${name}(z)`, complexVector('z', [NaN], [1])).re[0]).toBeNaN();
    }
  });
  it('uses the safe internal complex logarithm for complex powers', () => {
    const result = evaluate('z^(0.5,0)', complexVector('z', [1.7e308], [1.7e308]));
    const magnitude = Math.exp(reference(1.7e308, 1.7e308) / 2);
    expect(Math.abs(result.re[0] / (magnitude * Math.cos(Math.PI / 8)) - 1)).toBeLessThan(1e-13);
    expect(Math.abs(result.im![0] / (magnitude * Math.sin(Math.PI / 8)) - 1)).toBeLessThan(1e-13);
  });
  it('exports extreme logarithms through control let and raw write', async () => {
    const result = await simulate(`Complex logarithm\nR1 x 0 1k\n.control\nset filetype=ascii\nlet z = (1.7e308,1.7e308)\nlet a = ln(z)\nlet b = log(z)\nlet c = log10(z)\nwrite logs.raw a b c\n.endc\n.end`);
    const raw = result.control!.files![0].contents;
    expect(raw).not.toMatch(/nan|inf/i);
    expect(raw).toContain('710.073410');
  });
  it('matches ngspice-47 on an ordinary identical self-authored deck', async () => {
    const result = await simulate(`Complex logarithm ordinary\nR1 x 0 1k\n.control\nlet z = (3,4)\nlet a = ln(z)\nlet b = log(z)\nlet c = log10(z)\nlet ar = real(a)\nlet ai = imag(a)\nlet br = real(b)\nlet bi = imag(b)\nlet cr = real(c)\nlet ci = imag(c)\necho values $&ar $&ai $&br $&bi $&cr $&ci\nquit\n.endc\n.end\n`);
    expect(result.control!.output).toEqual(['values 1.60944 0.927295 1.60944 0.927295 0.69897 0.927295']);
  });
});
