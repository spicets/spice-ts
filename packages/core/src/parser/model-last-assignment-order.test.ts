import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parseModelCard } from './model-parser.js';

const card = (body: string) => parseModelCard(`.model q npn ${body}`.split(/\s+/), 1);

describe('model final assignment order', () => {
  it('distinguishes the native TRB alias counterexamples', () => {
    // ngspice-47 chooses 0.02 and 0.03 respectively; BJT alias support is separate (#3203).
    expect(Object.entries(card('TRB=.03 TRB1=.02').params)).toEqual([['TRB', 0.03], ['TRB1', 0.02]]);
    expect(Object.entries(card('TRB=.01 TRB1=.02 TRB=.03').params)).toEqual([['TRB1', 0.02], ['TRB', 0.03]]);
  });

  it('orders case-folded repeated assignments after interleaved keys in both syntaxes', () => {
    for (const body of ['rb=1 rc=2 re=3 RB=4 Rc=5', 'rb 1 rc 2 re 3 RB 4 Rc 5']) {
      expect(Object.entries(card(body).params)).toEqual([['RE', 3], ['RB', 4], ['RC', 5]]);
    }
  });

  it('preserves LEVEL selection and VERSION string semantics', () => {
    const model = parseModelCard('.model m nmos level=8 tox=1n VERSION=3.2.0 tox=2n version 3.3.0'.split(/\s+/), 1);
    expect(Object.entries(model.params)).toEqual([['LEVEL', 8], ['TOX', 2e-9]]);
    expect(model.version).toBe('3.3.0');
  });

  it('keeps bare flags and repeated LEVEL behavior', () => {
    const model = parseModelCard('.model m nmos level=4 xpart tox=1n LEVEL=8 tox=2n'.split(/\s+/), 1);
    expect(Object.entries(model.params)).toEqual([['XPART', 1], ['LEVEL', 4], ['TOX', 2e-9]]);
  });

  it('preserves order in public parsing and serialization', () => {
    const deck = 'title\n.model q npn (TRB=.01 TRB1=.02 TRB=.03)\n.end\n';
    const circuit = parse(deck);
    const expected = [['TRB1', 0.02], ['TRB', 0.03]];
    expect(Object.entries(circuit.compile().models.get('Q')!.params)).toEqual(expected);
    expect(Object.entries(parse(circuit.toNetlist()).compile().models.get('Q')!.params)).toEqual(expected);
  });

  it('preserves order for Circuit subcircuit model parsing', () => {
    const deck = 'title\n.subckt cell c b e\n.model q npn (TRB=.01 TRB1=.02 TRB=.03)\nQ1 c b e q\n.ends\nX1 c b 0 cell\n.end\n';
    const circuit = parse(deck);
    expect(Object.entries(circuit.compile().models.get('X1:Q')!.params)).toEqual([['TRB1', 0.02], ['TRB', 0.03]]);
  });
});
