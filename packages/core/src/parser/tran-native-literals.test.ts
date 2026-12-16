import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT deck, also run with ngspice-47.
const deck = `Native transient literals
V1 in 0 DC 1
R1 in 0 1k
.tran 1m5 3m5
.print tran v(in)
.end`;

describe('.tran native numeric literals', () => {
  it('parses timing fields with native suffix semantics', () => {
    expect(parse(deck).compile().analyses[0]).toMatchObject({
      type: 'tran', timestep: 0.001, stopTime: 0.003,
    });
  });

  it('simulates through the native stop time', async () => {
    const tran = (await simulate(deck)).transient!;
    expect(tran.time.at(-1)).toBeCloseTo(0.003, 12);
    expect(tran.voltage('in').at(-1)).toBeCloseTo(1, 12);
  });
});
