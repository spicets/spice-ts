import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT decks. Reference: ngspice-47, ngspice -n -b <deck>.
const deck = (card: string) => `Passive probe\nV1 in 0 AC 1\nR1 in out 1k\n${card}\n.ac lin 1 1k 1k\n.end\n`;

describe('unknown passive instance assignments', () => {
  it.each([
    'C1 out 0 1u TYPO=7', 'L1 out 0 1m TYPO=7',
    'C1 out 0 1u M 2 TYPO=7', 'L1 out 0 1m M 2 TYPO=7',
  ])('rejects %s with original context', async card => {
    const source = deck(card);
    const error = { code: 'PARSE_ERROR', line: 4, context: card, message: expect.stringMatching(/Unknown [CL] parameter 'TYPO' on [CL]1/) };
    expect(() => parse(source)).toThrow(expect.objectContaining(error));
    await expect(simulate(source)).rejects.toMatchObject(error);
  });
});
