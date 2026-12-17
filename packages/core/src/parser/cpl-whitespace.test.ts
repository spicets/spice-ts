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

describe('CPL whitespace model parameters', () => {
  it('parses and simulates the native whitespace form like the equals form', async () => {
    const whitespace = deck('R 10 L 1u G 0 C 1p length 1');
    const equals = deck('R=10 L=1u G=0 C=1p length=1');
    expect(parse(whitespace).compile().models.get('line')?.params)
      .toEqual(parse(equals).compile().models.get('line')?.params);
    const actual = (await simulate(whitespace)).dc!.voltage('out');
    const expected = (await simulate(equals)).dc!.voltage('out');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12);
  });
});
