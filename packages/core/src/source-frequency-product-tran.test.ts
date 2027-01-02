import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT licensed deck, also run unchanged with ngspice-47.
const deck = `source frequency regression
V1 1 0 SIN(0 1 1000)
R1 1 0 1
I2 0 2 SFFM(0 1 1000 0 100)
R2 2 0 1
V3 3 0 AM(0 1 0 100 1000)
R3 3 0 1
.tran 10u 250u
.end
`;

describe('source frequency product transient', () => {
  it('parses and simulates an ordinary deck with finite quarter-cycle outputs', async () => {
    const tran = (await simulate(deck)).transient!;
    expect(tran.time[tran.time.length - 1]).toBeCloseTo(0.00025, 12);
    for (const node of ['1', '2', '3']) {
      const values = tran.voltage(node);
      expect([...values].every(Number.isFinite)).toBe(true);
      expect(values[values.length - 1]).toBeCloseTo(1, 10);
    }
  });

  it('simulates explicitly extreme frequencies without nonfinite output', async () => {
    const extreme = deck.replaceAll('1000', '1e308');
    const tran = (await simulate(extreme)).transient!;
    expect(tran.time.length).toBeGreaterThan(1);
    for (const node of ['1', '2', '3']) {
      expect([...tran.voltage(node)].every(Number.isFinite)).toBe(true);
    }
  });
});
