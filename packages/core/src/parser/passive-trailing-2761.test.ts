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

  it.each([
    'C1 a 0 C=1n garbage', 'L1 a 0 L=1m Garbage',
    'C1 a 0 1n IC=0 GaRbAgE more', 'L1 a 0 1m iC=0 rubbish more',
    'C1 a 0 CMOD 1n IC=0 garbage', 'L1 a 0 LMOD 1m IC=0 garbage',
    'C1 a 0 1n CMOD IC=0 garbage', 'L1 a 0 1m LMOD IC=0 garbage',
  ])('rejects unconsumed tokens in %s', async card => {
    const deck = `passive trailing\nV1 a 0 1\nR1 a 0 1k\n${card}\n.model CMOD C(CAP=1n)\n.model LMOD L(IND=1m)\n.op\n.end\n`;
    await expect(simulate(deck)).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 4, context: card,
      message: expect.stringContaining(card.split(' ')[0]),
    });
  });

  it.each([
    'C1 a 0 1n IC=0', 'L1 a 0 1m IC=0',
    'C1 a 0 1 uF IC=0', 'L1 a 0 1 mH IC=0',
    'C1 a 0 C=1n', 'L1 a 0 L=1m',
    'C1 a 0 CMOD 1n IC=0', 'L1 a 0 LMOD 1m IC=0',
    'C1 a 0 1n CMOD IC=0', 'L1 a 0 1m LMOD IC=0',
  ])('accepts supported value, unit, model and IC syntax: %s', async card => {
    const deck = `passive valid\nV1 input 0 1\nR1 input a 1k\n${card}\n.model CMOD C(CAP=1n)\n.model LMOD L(IND=1m)\n.op\n.end\n`;
    await expect(simulate(deck)).resolves.toBeDefined();
  });
});
