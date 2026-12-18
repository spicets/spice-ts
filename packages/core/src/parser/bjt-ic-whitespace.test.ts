import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';
import { parseBJTInstance } from './bjt-parser.js';
import { tokenizeNetlist } from './tokenizer.js';

// Self-authored synthetic decks, MIT.
const deck = (polarity: 'NPN' | 'PNP', ic: string) => `BJT IC whitespace
VCC supply 0 ${polarity === 'NPN' ? 2 : -2}
RC supply c 1k
RB b 0 10k
Q1 c b 0 QMOD AREA=1 ${ic}
.model QMOD ${polarity}(IS=1e-14 BF=100 CJE=1n CJC=1n)
.tran 1n 20n uic
.end`;

describe('BJT whitespace IC vectors', () => {
  it('retains the original Q-card delimiters without changing generic tokens', () => {
    const valid = 'Q1 c b 0 QMOD AREA=1 IC 0.2,0.1';
    const invalid = 'Q1 c b 0 QMOD AREA=1 IC 0.2,,0.1';
    const [a, b] = tokenizeNetlist(`${valid}\n${invalid}`);
    expect(a.tokens).toEqual(b.tokens);
    expect([a.raw, b.raw]).toEqual([valid, invalid]);
  });
  it.each(['NPN', 'PNP'] as const)('matches assigned vectors for %s and changes the free-node transient', async polarity => {
    const sign = polarity === 'NPN' ? 1 : -1;
    const firstValues: number[] = [];
    for (const [vbe, vce] of [[0, 0], [0.2 * sign, sign]]) {
      const whitespace = (await simulate(deck(polarity, `IC ${vbe},${vce}`))).transient!;
      const assigned = (await simulate(deck(polarity, `IC=${vbe},${vce}`))).transient!;
      expect(whitespace.time.length).toBeGreaterThan(1);
      expect(whitespace.time.length).toBe(assigned.time.length);
      for (const [actual, reference] of [[whitespace.time, assigned.time], ...['b', 'c'].map(node => [whitespace.voltage(node), assigned.voltage(node)])]) {
        expect(actual.length).toBe(reference.length);
        for (let i = 0; i < actual.length; i++) {
          expect(Math.abs(actual[i] - reference[i])).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(reference[i]));
        }
      }
      firstValues.push(whitespace.voltage('b')[0]);
      // ngspice-47, identical circuit cards, first accepted UIC point.
      const nativeFirst = vbe === 0 ? 0.00000399998320006893 : 0.20000176930747385;
      expect(Math.abs(whitespace.voltage('b')[0] - sign * nativeFirst)).toBeLessThan(1e-9);
    }
    expect(Math.abs(firstValues[0] - firstValues[1])).toBeGreaterThan(0.01);
  });

  it.each(['IC', 'IC ,0.1', 'IC 0.2,', 'IC ,0.2,0.1', 'IC 0.2,,0.1', 'IC 0.2,0.1,', 'IC 0.2,0.1,,', 'IC 0.2,0.1,3', 'IC 0.2,0.1 junk', 'IC 0.2,0.1 IC=0,0'])('rejects malformed %s with source context', ic => {
    const text = deck('NPN', ic);
    let error: unknown;
    try { parse(text); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(ParseError);
    expect(error).toMatchObject({ code: 'PARSE_ERROR', line: 5 });
    expect((error as ParseError).context).toContain('Q1 c b 0 QMOD AREA=1 IC');
  });

  it.each(['IC ,0.2,0.1', 'IC 0.2,,0.1'])('rejects %s through subcircuit simulation', async ic => {
    const text = `BJT subcircuit\n.subckt cell c b\nQ1 c b 0 QMOD AREA=1 ${ic}\n.ends\nX1 c b cell\nV1 c 0 1\nV2 b 0 0.1\n.model QMOD NPN(IS=1e-14)\n.tran 1n 2n uic\n.end`;
    await expect(simulate(text)).rejects.toMatchObject({ code: 'PARSE_ERROR' });
  });

  it('accepts commas inside subcircuit IC expressions', async () => {
    const text = (ic: string) => `BJT subcircuit\n.subckt cell c b\nQ1 c b 0 QMOD AREA=1 ${ic}\n.ends\nX1 c b cell\nV1 c 0 1\nV2 b 0 0.1\n.model QMOD NPN(IS=1e-14)\n.tran 1n 2n uic\n.end`;
    const whitespace = (await simulate(text('IC {max(0.1,0.2)},0.1'))).transient!;
    const assigned = (await simulate(text('IC={max(0.1,0.2)},0.1'))).transient!;
    expect(whitespace.time.length).toBeGreaterThan(1);
    expect(Array.from(whitespace.voltage('c'))).toEqual(Array.from(assigned.voltage('c')));
    expect(Array.from(whitespace.voltage('b'))).toEqual(Array.from(assigned.voltage('b')));
  });

  it.each(['IC {max(0.1,0.2)},', 'IC {max(0.1,0.2)},,0.1', 'IC {max(0.1,0.2)},0.1,'])('rejects malformed expression vector %s', async ic => {
    const text = `BJT subcircuit\n.subckt cell c b\nQ1 c b 0 QMOD AREA=1 ${ic}\n.ends\nX1 c b cell\nV1 c 0 1\nV2 b 0 0.1\n.model QMOD NPN(IS=1e-14)\n.tran 1n 2n uic\n.end`;
    await expect(simulate(text)).rejects.toMatchObject({ code: 'PARSE_ERROR' });
  });

  it('reports invalid whitespace IC numbers in subcircuits with source context', async () => {
    const card = 'Q1 c b 0 QMOD AREA=1 IC 1e3k,0.1';
    const text = `BJT subcircuit\n.subckt cell c b\n${card}\n.ends\nX1 c b cell\nV1 c 0 1\nV2 b 0 0.1\n.model QMOD NPN(IS=1e-14)\n.tran 1n 2n uic\n.end`;
    await expect(simulate(text)).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 3, context: expect.stringContaining(card) });
  });

  it('preserves assigned single-component IC and mixed scalar/terminal semantics', () => {
    expect(parseBJTInstance(['Q1', 'c', 'b', '0', '0', '2', 'OFF', 'M=3', 'TEMP', '40', 'IC=0.2'], 5))
      .toMatchObject({ substrate: '0', modelName: '2', params: { M: 3, TEMP: 40, ICVBE: 0.2 } });
    expect(() => parse(deck('NPN', 'IC 0.2,0.1').replace('AREA=1 ', ''))).toThrow(ParseError);
  });
});
