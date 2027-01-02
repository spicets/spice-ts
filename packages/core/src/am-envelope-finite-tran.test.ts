import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT licensed decks. The ordinary deck is also run unchanged with ngspice-47.
const ordinary = `AM envelope ordinary
V1 1 0 AM(0.2 1 0.5 1 0.1)
R1 1 0 1
I2 0 2 AM(0.2 1 0.5 1 0.1)
R2 2 0 1
.tran 0.01 0.25
.end
`;
const extreme = `AM envelope finite
V1 1 0 AM(0 1e308 1e308 1 0.1)
R1 1 0 1e308
I2 0 2 AM(0 1e308 1e308 1 0.1)
R2 2 0 1e-308
V3 0 3 AM(0 1e308 1e308 1 0.1)
R3 3 0 1e308
I4 4 0 AM(0 1e308 1e308 1 0.1)
R4 4 0 1e-308
.tran 0.01 0.25
.end
`;

describe('AM envelope transient sources', () => {
  it('keeps voltage and current source outputs finite', async () => {
    const tran = (await simulate(extreme)).transient!;
    for (const [node, sign] of [['1', 1], ['2', 1], ['3', -1], ['4', -1]] as const) {
      const values = tran.voltage(node);
      expect(values.length).toBeGreaterThan(1);
      expect([...values].every(Number.isFinite)).toBe(true);
      expect(sign * values[values.length - 1]!).toBeGreaterThan(0);
    }
    const expected = 2 * Math.sin(Math.PI / 20) * 1e308;
    expect(tran.voltage('1').at(-1)! / expected).toBeCloseTo(1, 14);
    expect(tran.voltage('3').at(-1)! / -expected).toBeCloseTo(1, 14);
  });

  it('simulates ordinary voltage and current sources', async () => {
    const tran = (await simulate(ordinary)).transient!;
    const expected = 0.2 + 1.5 * Math.sin(Math.PI / 20);
    for (const node of ['1', '2']) {
      const values = tran.voltage(node);
      expect(values[values.length - 1]).toBeCloseTo(expected, 12);
    }
  });
});
