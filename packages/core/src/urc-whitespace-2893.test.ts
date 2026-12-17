// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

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
    expect(Math.abs(actual - 0.5)).toBeLessThanOrEqual(1e-10 + 1e-6 * 0.5);
  });
});
