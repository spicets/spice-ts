import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

// Self-authored public-domain reference deck. ngspice-47: 0 5 10.
const deck = `Interpolation source plot reference
V1 1 0 1
R1 1 0 1k
.control
set numdgt=15
setplot new
let x = vector(3)
let x[0] = 0
let x[1] = 1
let x[2] = 2
setscale x
let y = vector(3)
let y[0] = 0
let y[1] = 10
let y[2] = 20
setplot new
let t = vector(3)
let t[0] = 0
let t[1] = 0.5
let t[2] = 1
setscale t
let z = interpolate(unknown1.y)
echo $&z
quit
.endc
.end
`;

describe('interpolate source plot scale (#2559)', () => {
  it('uses the source plot scale for a constructed vector', async () => {
    const result = await simulate(deck);
    expect(result.control!.output).toEqual(['0 5 10']);
  });
  it('uses the plot scale changed after creating the source vector', async () => {
    const changed = deck.replace('setplot new\nlet t',
      'let x2 = x * 2\nsetscale x2\nsetplot new\nlet t');
    const result = await simulate(changed);
    expect(result.control!.output).toEqual(['0 2.5 5']);
  });
  it('matches nonuniform knots, interior points and native endpoint handling', async () => {
    const nonuniform = deck
      .replace('let x[2] = 2', 'let x[2] = 4')
      .replace('let t = vector(3)', 'let t = vector(7)')
      .replace('let t[0] = 0\nlet t[1] = 0.5\nlet t[2] = 1',
        'let t[0] = -1\nlet t[1] = 0\nlet t[2] = 0.5\nlet t[3] = 1\nlet t[4] = 2.5\nlet t[5] = 4\nlet t[6] = 5');
    const result = await simulate(nonuniform);
    expect(result.control!.output).toEqual(['-10 0 5 10 15 20 20']);
  });
  it('rejects unsupported higher-order polydegree instead of silently using linear interpolation', async () => {
    await expect(simulate(deck.replace('set numdgt=15', 'set numdgt=15\nset polydegree=2')))
      .rejects.toThrow('polydegree=1');
  });
  it('rejects a complex source vector as ngspice-47 does', async () => {
    const complex = deck.replace('setplot new\nlet t',
      'let sigcomplex = y + (0,1)\nsetplot new\nlet t')
      .replace('unknown1.y', 'unknown1.sigcomplex');
    await expect(simulate(complex)).rejects.toThrow('complex');
  });
  it('rejects complex values, missing scales, mismatched lengths and nonmonotonic scales', () => {
    const source = realVector('x', [0, 1, 2]);
    const target = realVector('t', [0, 0.5, 1]);
    const evaluate = (v: ControlVector, old: ControlVector | undefined, current: ControlVector | undefined) =>
      evaluateVectorExpression(parseVectorExpression('interpolate(v)'), {
        lookup: () => v, userFunction: () => undefined, degrees: () => false,
        sourceScale: () => old, scale: () => current,
      });
    expect(() => evaluate(complexVector('v', [1, 2, 3], [0, 1, 0]), source, target)).toThrow('complex');
    expect(() => evaluate(realVector('v', [1, 2, 3]), undefined, target)).toThrow('scales');
    expect(() => evaluate(realVector('v', [1, 2, 3]), source, undefined)).toThrow('scales');
    expect(() => evaluate(realVector('v', [1, 2]), source, target)).toThrow('length');
    expect(() => evaluate(realVector('v', [1, 2, 3]), realVector('x', [0, 2, 1]), target)).toThrow('monotonic');
    expect(() => evaluate(realVector('v', [1, 2, 3]), source, complexVector('t', [0, 1], [0, 0]))).toThrow('real scales');
    expect(evaluate(realVector('v', [1, 2, 3]), source, target).scale).toBe(target);
  });
});
