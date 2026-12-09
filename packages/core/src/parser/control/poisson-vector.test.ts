import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { evaluateVectorExpression, parseVectorExpression } from './vector-expression.js';
import { realVector } from './vector.js';

const fixture = readFileSync(new URL('./fixtures/poisson/oracle.cir', import.meta.url), 'utf8');
const distribution = readFileSync(new URL('./fixtures/poisson/distribution.cir', import.meta.url), 'utf8');
const deck = (script: string) => `poisson test\nV1 out 0 1\nR1 out 0 1k\n.control\nop\n${script}\n.endc\n.end`;

describe('real poisson control vectors', () => {
  it('executes the authored native oracle deck', async () => {
    const result = await simulate(fixture);
    expect(result.control!.output[0]).toBe('zero 0 negative 0 huge 1000 rowlen 3');
    const [, mean, sd] = result.control!.output[1].split(' ').map((value, i) => i ? Number(value) : value);
    expect(Number(mean)).toBeGreaterThan(3.8);
    expect(Number(mean)).toBeLessThan(4.2);
    expect(Number(sd)).toBeGreaterThan(1.8);
    expect(Number(sd)).toBeLessThan(2.2);
  });

  it('replays the seeded stream and produces nonnegative integer vector samples', async () => {
    const input = deck('setseed 55\nlet a=poisson(unitvec(128)*4)\nsetseed 55\nlet b=poisson(unitvec(128)*4)\necho $&a\necho $&b');
    const result = await simulate(input);
    expect(result.control!.output[0]).toBe(result.control!.output[1]);
    expect((await simulate(input)).control!.output).toEqual(result.control!.output);
    const values = result.control!.output[0].trim().split(/\s+/).map(Number);
    expect(values).toHaveLength(128);
    expect(values.every(value => Number.isSafeInteger(value) && value >= 0)).toBe(true);
  });

  it('meets fixed theoretical moment bounds for an independent seed', async () => {
    const result = await simulate(distribution);
    const [, mean, sd] = result.control!.output[0].split(/\s+/).map(Number);
    expect(mean).toBeGreaterThan(3.8);
    expect(mean).toBeLessThan(4.2);
    expect(sd).toBeGreaterThan(1.8);
    expect(sd).toBeLessThan(2.2);
  });

  it('preserves independent multidimensional shape and scale', () => {
    const scale = realVector('time', [0, 1, 2, 3, 4, 5]);
    const input = { ...realVector('x', [0, 0, 0, 0, 0, 0], scale), dims: [2, 3] };
    const output = evaluateVectorExpression(parseVectorExpression('poisson(x)'), {
      lookup: () => input, userFunction: () => undefined, degrees: () => false, random: () => 0,
    });
    expect(output.dims).toEqual([2, 3]);
    expect(output.dims).not.toBe(input.dims);
    expect(output.scale).toBe(scale);
    expect(Array.from(output.re)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('keeps complex input explicitly unsupported', async () => {
    await expect(simulate(deck('let a=poisson(j(1))'))).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTROL_COMMAND', command: 'let' });
  });
});
