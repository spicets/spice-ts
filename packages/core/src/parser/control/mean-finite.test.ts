import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { complexVector, realVector, type ControlVector } from './vector.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';

// Self-authored decks and vectors, MIT. Extreme expectations are analytic, not native oracles.
function evaluate(vector: ControlVector): ControlVector {
  return evaluateVectorExpression(parseVectorExpression('mean(v)'), {
    lookup: () => vector, userFunction: () => undefined, degrees: () => false,
  });
}
function close(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  if (expected === 0) expect(actual).toBe(0);
  else expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-12);
}
async function publicMean(re: number[], im?: number[]): Promise<number[]> {
  const assignments = (name: string, values: number[]) => [
    `let ${name} = vector(${values.length})*0`,
    ...values.map((value, index) => `let ${name}[${index}] = ${value}`),
  ].join('\n');
  const result = await simulate(`Finite mean self-authored MIT
V1 in 0 1
R1 in 0 1k
.control
set filetype=ascii
${assignments('x', re)}
${im ? assignments('y', im) : ''}
let m = mean(${im ? 'x+j(y)' : 'x'})
print m
write mean.raw m
.endc
.end`);
  const raw = result.control!.files![0].contents;
  return raw.split('Values:\n')[1].trim().split(/\s+/).at(-1)!.split(',').map(Number);
}

describe('finite control vector means', () => {
  it.each([
    [[1e308, 1e308], 1e308],
    [[-1e308, -1e308], -1e308],
    [[1e308, 1e308, -1e308, -1e308], 0],
    [[1e-300, 1e-300], 1e-300],
    [[-5, 2, 9], 2],
  ])('exports real mean of %s', async (values, expected) => {
    close((await publicMean(values))[0], expected);
  });

  it.each([
    [[1e308, 1e308], [-1e308, -1e308], 1e308, -1e308],
    [[1e308, 1e308, -1e308, -1e308], [-1e308, -1e308, 1e308, 1e308], 0, 0],
    [[1e-300, 1e-300], [-1e-300, -1e-300], 1e-300, -1e-300],
    [[-5, 2, 9], [6, -3, 0], 2, 1],
  ])('exports independent complex means for %s and %s', async (re, im, expectedRe, expectedIm) => {
    const result = await publicMean(re, im);
    close(result[0], expectedRe);
    close(result[1], expectedIm);
  });

  it('matches ngspice-47 on the identical ordinary deck', async () => {
    // ngspice -b: r=2, z=(2,1); the extreme p prints inf in ngspice.
    const result = await simulate(`Finite means self-authored MIT
V1 in 0 1
R1 in 0 1k
.control
set numdgt=15
let x=vector(3)*0
let x[0]=-5
let x[1]=2
let x[2]=9
let y=vector(3)*0
let y[0]=6
let y[1]=-3
let y[2]=0
let r=mean(x)
let z=mean(x+j(y))
print r z
let big=vector(2)*0+1e308
let p=mean(big)
print p
write mean.raw r z p
quit
.endc
.end`);
    const lines = result.control!.files![0].contents.split('Values:\n')[1].trim().split('\n');
    const values = lines.map(line => line.trim().split(/\s+/).at(-1)!.split(',').map(Number));
    close(values[0][0], 2);
    close(values[1][0], 2);
    close(values[1][1], 1);
    close(values[2][0], 1e308);
  });

  it.each([
    [[1e308, 1e308, 1e307, -1e308, -1e308, -1e307], 0],
    [[1e308, 1e308, -1e308, -1e308, 1e-100], 2e-101],
  ])('preserves cancellation and residuals after overflow for %s', (values, expected) => {
    close(evaluate(realVector('v', values)).re[0], expected);
    const complex = evaluate(complexVector('v', values, values));
    close(complex.re[0], expected);
    close(complex.im![0], expected);
  });

  it('rounds tiny residuals after overflowing cancellation', () => {
    const high = [1e308, 1e308, -1e308, -1e308];
    const tiny = Number.MIN_VALUE;
    const result = evaluate(complexVector('v', [...high, tiny, tiny, tiny], [...high, -tiny, -tiny, -tiny]));
    expect(result.re[0]).toBe(0);
    expect(Object.is(result.im![0], -0)).toBe(true);
    const subnormal = evaluate(realVector('v', [...high, tiny, tiny, tiny, tiny, tiny, tiny]));
    expect(subnormal.re[0]).toBe(tiny);
  });

  it('retains empty and nonfinite component semantics', () => {
    expect(evaluate(realVector('v', [])).re[0]).toBeNaN();
    expect(evaluate(realVector('v', [Infinity, 1])).re[0]).toBe(Infinity);
    expect(evaluate(realVector('v', [Infinity, -Infinity])).re[0]).toBeNaN();
    const result = evaluate(complexVector('v', [Infinity, 1], [1e308, 1e308]));
    expect(result.re[0]).toBe(Infinity);
    close(result.im![0], 1e308);
  });
});
