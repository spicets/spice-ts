import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';
import { ParseError } from './errors.js';

// Self-authored MIT fixtures. ngspice-47, identical titled decks with a 1k load:
// DC 1 garbage and DC 1 2, for both V and I, exit 1 (unknown parameter).
const deck = (card: string) => `source test\n${card}\nR1 a 0 1k\n.op\n.end\n`;

describe('independent source trailing clauses (#2763)', () => {
  it.each(['V1 a 0 DC 1 garbage', 'I1 a 0 DC 1m garbage'])('reports %s on public parse and simulate', async (card) => {
    try {
      parse(deck(card));
      expect.fail('source card was accepted');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ code: 'PARSE_ERROR', line: 2, context: card });
      expect((error as Error).message).toContain(card.split(' ')[0]);
      expect((error as Error).message).toContain('garbage');
    }
    await expect(simulate(deck(card))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 2, context: card });
  });
});
