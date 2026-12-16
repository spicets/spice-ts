import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';
import { complexVector, realVector, type ControlVector } from './vector.js';

// Self-authored MIT deck, checked with ngspice-47: display reports [2,3]
// for y, a, r, i and c; cr is complex (2,1), (2.280693341665298,1.096157889501519), (2.530834810483159,1.185379617655596).
const deck = `let x=vector(6)
reshape x [2][3]
let y=sqrt(x)
let row=y[1]
let a=abs(x-4)
let ar=a[1]
let z=x+j(x+1)
let r=real(z)
let i=imag(z)
let c=sqrt(z)
let rr=r[1]
let ir=i[1]
let cr=c[1]
echo sqrt $&row
echo abs $&ar
echo real $&rr
echo imag $&ir`;

function evaluate(expression: string, input: ControlVector): ControlVector {
  return evaluateVectorExpression(parseVectorExpression(expression), {
    lookup: () => input, userFunction: () => undefined, degrees: () => false,
  });
}

describe('elementwise control vector dimensions', () => {
  it('retains row selection through the native sqrt deck', async () => {
    const result = await simulate(`shape oracle\nV1 1 0 1\nR1 1 0 1k\n.control\nop\n${deck}\n.endc\n.end`);
    expect(result.control?.output).toEqual(['sqrt 1.73205 2 2.23607', 'abs 1 0 1', 'real 3 4 5', 'imag 4 5 6']);
    const input = { ...realVector('x', [0, 1, 2, 3, 4, 5]), dims: [2, 3] };
    const row = evaluate('sqrt(x)[1]', input);
    expect(Array.from(row.re)).toHaveLength(3);
    [Math.sqrt(3), 2, Math.sqrt(5)].forEach((value, i) => expect(Math.abs(row.re[i] - value)).toBeLessThanOrEqual(1e-12));
  });

  it('matches the native complex square root row', () => {
    const input = { ...complexVector('x', [0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6]), dims: [2, 3] };
    const row = evaluate('sqrt(x)[1]', input);
    const re = [2, 2.280693341665298, 2.530834810483159];
    const im = [1, 1.096157889501519, 1.185379617655596];
    expect(row.re).toHaveLength(3);
    re.forEach((value, i) => expect(Math.abs(row.re[i] - value)).toBeLessThanOrEqual(1e-12));
    im.forEach((value, i) => expect(Math.abs(row.im![i] - value)).toBeLessThanOrEqual(1e-12));
  });

  it.each(['sqrt(x)', 'abs(x)', 'real(x)', 'imag(x)', 'phase(x)', 'db(x)', 'conj(x)'])
  ('retains independent dimensions and scale for %s in 2D and 3D', (expression) => {
    for (const dims of [[2, 3], [1, 2, 3]]) {
      const scale = realVector('time', [0, 1, 2, 3, 4, 5]);
      const input = { ...complexVector('x', [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6], scale), dims };
      const output = evaluate(expression, input);
      expect(output.dims).toEqual(dims);
      expect(output.dims).not.toBe(dims);
      expect(output.scale).toBe(scale);
    }
  });

  it('leaves scalars, 1D vectors, reductions and constructors unshaped', () => {
    expect(Array.from(evaluate('sqrt(x)', realVector('x', [4])).re)).toEqual([2]);
    expect(evaluate('sqrt(x)', realVector('x', [1, 4])).dims).toBeUndefined();
    const input = { ...realVector('x', [2, 1, 2, 3, 4, 5]), dims: [2, 3] };
    expect(evaluate('length(x)', input).dims).toBeUndefined();
    expect(evaluate('mean(x)', input).dims).toBeUndefined();
    expect(evaluate('vector(x)', input).dims).toBeUndefined();
  });
});
