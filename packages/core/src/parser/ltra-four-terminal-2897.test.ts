// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, identical to the ngspice-47 operating point oracle.
const deck = `Four terminal LTRA operating point
VREF1 ref1 0 2
VREF2 ref2 0 3
VIN in ref1 1
O1 in ref1 out ref2 line
RL out ref2 50
.model line LTRA(R=1 L=1u C=1n LEN=1)
.op
.end`;

describe('four-terminal LTRA (#2897)', () => {
  it('simulates separate port references with differential DC voltage', async () => {
    const dc = (await simulate(deck)).dc!;
    expect(dc.voltage('out') - dc.voltage('ref2')).toBeCloseTo(50 / 51, 8);
  });
});
