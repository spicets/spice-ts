import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

// Self-authored MIT deck; ngspice-47 license and provenance: benchmarks/SOURCES.md.
describe('native POLY multipliers', () => {
  // Identical self-authored MIT decks were run with ngspice-47 -b.
  it.each([
    ['g', '1k5', 1, -1000], ['g', '1k5', 2, -2000],
    ['g', '2e-3kHz', 1, -2], ['g', '2e-3kHz', 2, -4],
    ['f', '1k5', 1, 1000], ['f', '1k5', 2, 2000],
    ['f', '2e-3kHz', 1, 2], ['f', '2e-3kHz', 2, 4],
    ['g', '1d+2', 1, -1], ['g', '1d-2', 1, -1],
    ['f', '1d+2', 1, 1], ['f', '1d-2', 1, 1],
  ])('matches native %s multiplier %s with input %i', async (kind, multiplier, input, expected) => {
    const source = kind === 'g' ? 'g1 out 0 poly(1) in 0 0 1' : 'f1 out 0 poly(1) v1 0 1';
    const deck = `poly multiplier\nv1 in 0 ${input}\nrctrl in 0 1\n${source} m=${multiplier}\nr1 out 0 1\n.op\n.end\n`;
    const result = await simulate(deck);
    expect(Math.abs(result.dc!.voltage('out') - expected)).toBeLessThanOrEqual(1e-12);
    expect(Math.abs((result.dc!.voltage('out') - expected) / expected)).toBeLessThanOrEqual(1e-12);
  });

  it('uses the native scale rather than RKM notation', async () => {
    const result = await simulate('poly multiplier\nv1 in 0 1\ng1 out 0 poly(1) in 0 0 1 m=1k5\nr1 out 0 1\n.op\n.end');
    expect(result.dc!.voltage('out')).toBeCloseTo(-1000, 9);
  });

  it('reports the original POLY card for a nonfinite multiplier', () => {
    const card = 'g1 out 0 poly(1) in 0 0 1 m=1e999';
    try {
      parse(`invalid\nv1 in 0 1\n${card}\nr1 out 0 1\n.op\n.end`);
      expect.fail('expected a parse error');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 3, context: card });
    }
  });

  it('reports the original POLY card for an empty multiplier', () => {
    const card = 'g1 out 0 poly(1) in 0 0 1 m=';
    expect(() => parse(`invalid\nv1 in 0 1\n${card}\nr1 out 0 1\n.op\n.end`))
      .toThrow(expect.objectContaining({ name: 'ParseError', line: 3, context: card }));
  });

  it.each(['e', 'h'])('still ignores the multiplier on %s sources', async type => {
    const control = type === 'e' ? 'in 0' : 'v1';
    const result = await simulate(`ignored multiplier\nv1 in 0 1\nrctrl in 0 1\n${type}1 out 0 poly(1) ${control} 0 1 m=1e999\nr1 out 0 1\n.op\n.end`);
    expect(result.dc!.voltage('out')).toBe(type === 'e' ? 1 : -1);
  });

  it.each(['{gain}', '2*{gain}', "2*'gain'"])('keeps deferred subcircuit multiplier %s', async multiplier => {
    const deck = `deferred multiplier\n.subckt amp in out params: gain=3\ng1 out 0 poly(1) in 0 0 1 m=${multiplier}\n.ends\nv1 in 0 1\nx1 in out amp\nr1 out 0 1\n.op\n.end`;
    const result = await simulate(deck);
    expect(result.dc!.voltage('out')).toBe(multiplier === '{gain}' ? -3 : -6);
  });

  it('does not broaden direct behavioral numeric syntax', () => {
    expect(() => parse('direct b\nb1 out 0 i=1k5\nr1 out 0 1\n.op\n.end')).toThrow(ParseError);
  });
});
