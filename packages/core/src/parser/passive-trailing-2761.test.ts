import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('passive trailing tokens', () => {
  it('rejects the original capacitor false success with line context', async () => {
    const card = 'C1 a 0 1n IC=0 garbage';
    const deck = `passive trailing\nV1 a 0 1\nR1 a 0 1k\n${card}\n.op\n.end\n`;
    await expect(simulate(deck)).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 4, context: card,
    });
  });
});
