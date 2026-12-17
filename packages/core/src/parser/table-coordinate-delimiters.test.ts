// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { parse } from './index.js';

// Self-authored MIT decks. Expected OP voltages were checked with ngspice-47.
const deck = (type: string, coordinates: string, input: number) => `MIT TABLE
V1 in 0 ${input}
${type}1 out 0 TABLE {v(in)} = ${coordinates}
R1 out 0 1
.op
.end`;

describe('TABLE coordinate delimiters (#2859)', () => {
  for (const type of ['E', 'G']) {
    for (const coordinates of ['0 0 2 2', '(0,0), (2,2)', '(0,0) (2,2)', '(0,0,2,2)']) {
      for (const [input, output] of [[-1, 0], [.5, .5], [3, 2]]) {
        it(`${type} ${coordinates} at ${input}`, async () => {
          const result = await simulate(deck(type, coordinates, input));
          expect(Math.abs(result.dc!.voltage('out') - (type === 'E' ? output : -output))).toBeLessThan(1e-9);
        });
      }
    }
  }
  it.each(['-1 -2 0 0 1 3', '(-1,-2), (0,0), (1,3)'])('retains the smoothed knot for %s', async coordinates => {
    const result = await simulate(deck('E', coordinates, 0));
    expect(result.dc!.voltage('out')).toBeCloseTo(.025, 9);
  });
  it.each(['E', 'G'])('retains continuation, scoped coordinates and multiplier for %s', async type => {
    const source = `MIT scoped TABLE\n.subckt lookup in out params: high=2 mult=2\n${type}1 out 0 TABLE {v(in)} = 0 0\n+ {high} {high} m={mult}\n.ends\nV1 in 0 .5\nX1 in out lookup high=2 mult=2\nR1 out 0 1\n.op\n.end`;
    const result = await simulate(source);
    expect(result.dc!.voltage('out')).toBeCloseTo(type === 'E' ? .5 : -1, 9);
  });
  it('retains a multiplier adjacent to a closing parenthesis', async () => {
    const result = await simulate(deck('G', '(0,0)(2,2)m=2', .5));
    expect(result.dc!.voltage('out')).toBeCloseTo(-1, 9);
  });
  it.each(['E', 'G'])('rejects odd coordinates and trailing junk with %s source context', type => {
    for (const coordinates of ['0 0 2', '(0,0), (2,2) garbage', '0 0 2 2 junk', '0 0 2 2 junk junk']) {
      const card = `${type}1 out 0 TABLE {v(in)} = ${coordinates}`;
      let caught: unknown;
      try { parse(`MIT invalid\n${card}\n.end`); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(ParseError);
      expect((caught as ParseError).message).toContain(`TABLE source '${type}1'`);
      expect((caught as ParseError).line).toBe(2);
      expect((caught as ParseError).context).toBe(card);
    }
  });
});
