// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (model: string) => `probe
V1 in 0 1
P1 in 0 out 0 line
R1 out 0 1k
.model line CPL (${model})
.op
.print op v(out)
.end
`;

const vectorDeck = (model: string) => `probe
V1 in 0 1
R0 in a 50
R2 b 0 10
P1 a b 0 out out2 0 line
R3 out 0 100
R4 out2 0 100
.model line CPL (${model})
.op
.print op v(out) v(out2)
.end
`;

const params = (netlist: string) => parse(netlist).compile().models.get('line')!.params;
const closeToNgspice = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-6 * Math.abs(expected) + 1e-10);
};

describe('CPL whitespace model parameters', () => {
  it('parses and simulates the native whitespace form like the equals form', async () => {
    const whitespace = deck('R 10 L 1u G 0 C 1p length 1');
    const equals = deck('R=10 L=1u G=0 C=1p length=1');
    expect(params(whitespace)).toEqual(params(equals));
    expect(params(whitespace)).toEqual({ 'R[0]': 10, 'L[0]': 1e-6, 'G[0]': 0, 'C[0]': 1e-12, LENGTH: 1 });
    const actual = (await simulate(whitespace)).dc!.voltage('out');
    const expected = (await simulate(equals)).dc!.voltage('out');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12);
    closeToNgspice(actual, 0.9900990098990198);
  });

  it('preserves upper-triangle vector boundaries and matches ngspice', async () => {
    const whitespace = vectorDeck('R 0.5 0 0.5 L 247.3e-9 31.65e-9 247.3e-9 C 31.4e-12 -2.45e-12 31.4e-12 G 0 0 0 length 0.3048');
    const equals = vectorDeck('R=0.5 0 0.5 L=247.3e-9 31.65e-9 247.3e-9 C=31.4e-12 -2.45e-12 31.4e-12 G=0 0 0 length=0.3048');
    expect(params(whitespace)).toEqual(params(equals));
    expect(params(whitespace)).toEqual({ 'R[0]': 0.5, 'R[1]': 0, 'R[2]': 0.5,
      'L[0]': 247.3e-9, 'L[1]': 3165 * 1e-11, 'L[2]': 247.3e-9,
      'C[0]': 31.4e-12, 'C[1]': -2.45e-12, 'C[2]': 31.4e-12,
      'G[0]': 0, 'G[1]': 0, 'G[2]': 0, LENGTH: 0.3048 });
    const actual = (await simulate(whitespace)).dc!;
    const equivalent = (await simulate(equals)).dc!;
    for (const [node, reference] of [['out', 0.665990020796637], ['out2', 0]] as const) {
      expect(Math.abs(actual.voltage(node) - equivalent.voltage(node))).toBeLessThanOrEqual(1e-12);
      closeToNgspice(actual.voltage(node), reference);
    }
  });

  it('accepts mixed syntax, case, and native numeric literals', () => {
    expect(params(deck('r 10 l=1e0u g 0 c=1p LeNgTh 1')))
      .toEqual(params(deck('R=10 L=1u G=0 C=1p length=1')));
  });

  it.each(['R 10 L nope', 'R 10 L', 'R 10 L C 1p', 'R 10 bogus=2', 'R 10 bogus 2', 'R 10 length', 'R 10 length 1+2'])
  ('rejects malformed or unknown fields: %s', model => {
    expect(() => parse(deck(model)).compile()).toThrow();
  });
});
