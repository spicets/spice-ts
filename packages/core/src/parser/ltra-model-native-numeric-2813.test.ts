// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored deck. ngspice-47, identical deck, .op: v(out) = 0.04761905 V.
const opDeck = (r: string) => `LTRA model numeric OP
V1 in 0 1
O1 in 0 out 0 tl
R1 out 0 50
.model tl ltra R=${r} L=1u C=1n len=1
.op
.end`;

describe('LTRA model native numeric literals (#2813)', () => {
  it('public OP treats embedded R as the native scaled prefix', async () => {
    const embedded = await simulate(opDeck('1k5'));
    const control = await simulate(opDeck('1000'));
    const actual = embedded.dc!.voltage('out');
    console.info('LTRA OP embedded:', actual, 'explicit:', control.dc!.voltage('out'));
    expect(Math.abs(actual - 0.04761905)).toBeLessThanOrEqual(1e-6);
    expect(actual).toBe(control.dc!.voltage('out'));
    expect(parse(opDeck('1k5')).compile().models.get('tl')?.params.R).toBe(1000);
  });
});
