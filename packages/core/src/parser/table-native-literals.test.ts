// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { parse } from './index.js';
import { parseNumber } from './tokenizer.js';

const deck = (name: string) => readFileSync(new URL(`../../../../benchmarks/table-native-literals/${name}.cir`, import.meta.url), 'utf8');

describe('TABLE native literal coordinates (#2829)', () => {
  it.each([['e', 1.5], ['g', -1.5]] as const)('simulates %s midpoint against ngspice', async (name, expected) => {
    const result = await simulate(deck(name));
    expect(Math.abs(result.dc!.voltage('out') - expected)).toBeLessThan(1e-8);
  });

  it.each(['E', 'G'])('rejects native duplicate and decreasing x values for %s with source context', type => {
    for (const pairs of ['(1k5,1) (1k8,2)', '(1.2k,1) (1k5,2)']) {
      const card = `${type}lookup out 0 TABLE {v(in)} = ${pairs}`;
      let caught: unknown;
      try { parse(`MIT invalid\n${card}\n.end`); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(ParseError);
      expect((caught as ParseError).message).toMatch(new RegExp(`TABLE source '${type}lookup'.*strictly increasing`));
      expect((caught as ParseError).line).toBe(2);
      expect((caught as ParseError).context).toBe(card);
    }
  });

  it.each(['E', 'G'])('rejects non-finite numeric x and y values for %s', type => {
    for (const pairs of ['(0,0) (1e999,1)', '(0,0) (1,1e999)']) {
      expect(() => parse(`MIT invalid\n${type}lookup out 0 TABLE {v(in)} = ${pairs}\n.end`)).toThrow(/finite/);
    }
  });

  it.each(['E', 'G'])('handles exponents, units and braced coordinates for %s', async type => {
    const source = `MIT literals\n.param hi=1200 yy=2\nVinput in 0 1100\n${type}lookup out 0 TABLE {v(in)} = (1e3volt,1) ({hi},{yy})\nRload out 0 1\n.op\n.end`;
    const result = await simulate(source);
    expect(Math.abs(result.dc!.voltage('out') - (type === 'E' ? 1.5 : -1.5))).toBeLessThan(1e-8);
  });

  it('does not change generic RKM parsing', () => expect(parseNumber('1k5')).toBe(1500));
});
