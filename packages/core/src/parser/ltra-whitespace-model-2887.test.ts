// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (model: string) => `Native whitespace LTRA model
V1 in 0 DC 0 AC 1
O1 in 0 out 0 line
R1 out 0 50
.model line LTRA(${model})
.ac lin 3 1k 3k
.print ac vr(out) vi(out)
.end`;

describe('LTRA whitespace model parameters (#2887)', () => {
  it('simulates whitespace-separated model values like equals values', async () => {
    const whitespace = (await simulate(deck('R 1 L 1u G 0 C 1n LEN 1'))).ac!;
    const equals = (await simulate(deck('R=1 L=1u G=0 C=1n LEN=1'))).ac!;
    expect(whitespace.voltage('out')).toEqual(equals.voltage('out'));
  });
});
