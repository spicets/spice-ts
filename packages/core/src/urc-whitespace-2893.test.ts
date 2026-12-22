// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';
import { ParseError } from './errors.js';

// Self-authored MIT decks, also run unchanged with ngspice-47.
const deck = (instance: string, model: string) => `probe
V1 in 0 1
U1 in out 0 line ${instance}
R1 out 0 1k
.model line URC (${model})
.op
.print op v(out)
.end
`;
const whitespace = deck('L 1 N 3', 'RPERL 1k CPERL 1p K 2');
const equals = deck('L=1 N=3', 'RPERL=1k CPERL=1p K=2');

describe('URC whitespace parameters', () => {
  it('parses and simulates whitespace and equals forms identically', async () => {
    expect(parse(whitespace).toNetlist()).toBe(parse(equals).toNetlist());
    const actual = (await simulate(whitespace)).dc!.voltage('out');
    const control = (await simulate(equals)).dc!.voltage('out');
    expect(Math.abs(actual - control)).toBeLessThanOrEqual(1e-12);
    const native = 0.5000000000000003;
    expect(Math.abs(actual - native)).toBeLessThanOrEqual(1e-10 + 1e-6 * Math.abs(native));
  });

  it('accepts mixed forms, case and native numeric literals', async () => {
    const mixed = deck('l 1e0 n=3', 'rperl=1k2 cperl 1e3p k 2e-3k');
    const canonical = deck('L=1 N=3', 'RPERL=1k CPERL=1n K=2');
    expect(parse(mixed).toNetlist()).toBe(parse(canonical).toNetlist());
    const actual = (await simulate(mixed)).dc!.voltage('out');
    const control = (await simulate(canonical)).dc!.voltage('out');
    expect(Math.abs(actual - control)).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(actual - 0.5000000000000003)).toBeLessThanOrEqual(1e-10 + 1e-6 * 0.5000000000000003);
  });

  it.each([
    ['L 1 N', 'K 2'], ['L 1 N xyz', 'K 2'], ['L 1 BAD 2', 'K 2'],
    ['L 1 N 3 LUMPS 3', 'K 2'], ['L 1', 'K'], ['L 1', 'K xyz'],
    ['L 1', 'K 2 BAD 3'], ['L 1', 'K 2 K 3'], ['L 1', 'K=2=3'],
  ])('rejects invalid parameters %s / %s', (instance, model) => {
    expect(() => parse(deck(instance, model)).compile()).toThrow(ParseError);
  });
});
