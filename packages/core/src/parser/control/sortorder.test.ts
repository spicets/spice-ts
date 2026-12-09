import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';
import { realVector } from './vector.js';

// Self-authored MIT deck, ngspice-47: 1 3 0 2.
const run = (script: string) => simulate(`sortorder oracle\nV1 1 0 1\nR1 1 0 1k\n.control\nop\n${script}\n.endc\n.end`);

describe('sortorder control vectors', () => {
  it('orders indices without mutating its input and permits downstream indexing', async () => {
    const result = await run(`compose x values 3 1 4 2
let order = SoRtOrDeR(x)
let first = x[order[0]]
echo $&order / $&x / $&first`);
    expect(result.control?.output).toEqual(['1 3 0 2 / 3 1 4 2 / 1']);
  });

  // macOS ngspice-47 uses libc qsort, whose equal-key ordering is not stable.
  it('matches measured negative and equal-key ordering, including reshaped rows', async () => {
    const result = await run(`let x=vector(8)
let x[0]=2
let x[1]=-1
let x[2]=2
let x[3]=-1
let x[4]=2
let x[5]=0
let x[6]=-1
let x[7]=0
let o=sortorder(x)
echo $&x / $&o
let a=unitvec(8)
let b=sortorder(a)
echo $&b
reshape x [2][4]
let z=sortorder(x)
let row=z[1]
echo $&row`);
    expect(result.control?.output).toEqual([
      '2 -1 2 -1 2 0 -1 0 / 6 3 1 5 7 4 2 0',
      '7 1 2 3 4 5 6 0',
      '7 4 2 0',
    ]);
  });

  it.each([
    ['1 2 3 4', '0 1 2 3'],
    ['4 3 2 1', '3 2 1 0'],
    ['42', '0'],
    ['3 1 1 2', '1 2 3 0'],
  ])('sorts %s as ngspice-47', async (values, expected) => {
    const result = await run(`compose x values ${values}\nlet o=sortorder(x)\necho $&o`);
    expect(result.control?.output).toEqual([expected]);
  });

  it('matches native equal-key partitioning for vectors longer than 40', async () => {
    const values = Array.from({ length: 41 }, (_, i) => ((i * 13 + 28) % 11) - 5);
    const assignments = values.map((value, i) => `let x[${i}]=${value}`).join('\n');
    const result = await run(`let x=vector(41)\n${assignments}\nlet o=sortorder(x)\necho $&o`);
    expect(result.control?.output).toEqual([
      '30 8 19 36 3 14 25 20 31 9 26 4 15 37 10 32 21 5 16 27 38 11 22 33 0 17 39 28 6 23 34 12 1 29 7 40 18 24 13 35 2',
    ]);
  });

  it('preserves a vector scale and independent dimensions', () => {
    const scale = realVector('time', [0, 1, 2, 3]);
    const input = { ...realVector('x', [3, 1, 4, 2], scale), dims: [2, 2] };
    const output = evaluateVectorExpression(parseVectorExpression('sortorder(x)'), {
      lookup: () => input, userFunction: () => undefined, degrees: () => false,
    });
    expect(output.scale).toBe(scale);
    expect(output.dims).toEqual([2, 2]);
    expect(output.dims).not.toBe(input.dims);
    expect(Array.from(input.re)).toEqual([3, 1, 4, 2]);
  });

  it('reports complex and nonfinite inputs through existing structured errors', async () => {
    await expect(run('let x=sortorder(j(1))')).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTROL_COMMAND' });
    await expect(run('let x=sortorder(exp(1000))')).rejects.toMatchObject({ code: 'CONTROL_SCRIPT_ERROR' });
  });
});
