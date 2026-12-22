import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parseNumber } from './tokenizer.js';
import { simulate } from '../simulate.js';

// Self-authored decks. Expected OP voltages captured with ngspice-47, numdgt=15.
const gains = [['2', 2], ['-2', -2], ['1e-3k', 1], ['1k5', 1000], ['5m5il', 0.005]] as const;
const cards: Record<string, (gain: string) => string> = {
  E: gain => `E1 (out 0) (in 0) ${gain}`,
  G: gain => `G1 (0 out) (in 0) ${gain}`,
  H: gain => `H1 (out 0) Vsense ${gain}`,
  F: gain => `F1 (0 out) Vsense ${gain}`,
};
function deck(type: string, gain: string): string {
  return `controlled gain oracle\nV1 in 0 1\nVsense in sense 0\nRin sense 0 1\n${cards[type](gain)}\nRout out 0 1\n.op\n.control\nset numdgt=15\nop\nprint v(out)\nquit\n.endc\n.end\n`;
}

describe('linear controlled-source gains against ngspice-47', () => {
  for (const type of Object.keys(cards)) {
    for (const [literal, expected] of gains) {
      it(`${type} ${literal} parsed gain`, () => {
        const source = parse(deck(type, literal)).toIR().components.find(c => c.id === `${type}1`);
        expect(Number(source?.displayValue)).toBe(expected);
      });
      it(`${type} ${literal} OP`, async () => {
        const result = await simulate(deck(type, literal));
        const actual = result.dc!.voltage('out');
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-9 : 1e-12);
      });
    }
  }
  it('keeps generic RKM parsing', () => expect(parseNumber('1k5')).toBe(1500));
  for (const type of Object.keys(cards)) {
    it(`${type} rejects a separate trailing token`, () => {
      expect(() => parse(deck(type, '1k5 extra'))).toThrow();
    });
  }
});
