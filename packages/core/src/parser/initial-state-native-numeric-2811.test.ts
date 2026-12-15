import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// MIT. ngspice-47: ngspice -n -b <deck> using this exact circuit.
const deck = (value: string) => `Initial state literal probe MIT
R1 x 0 1k
C1 x 0 1u
.ic V(x)=${value}
.tran 1n 2n uic
.print tran v(x)
.end`;

describe('initial-state native literals (#2811)', () => {
  it('matches ngspice UIC decay for 1k5 and explicit 1000', async () => {
    const actual = (await simulate(deck('1k5'))).transient!;
    const explicit = (await simulate(deck('1000'))).transient!;
    const voltages = actual.voltage('x');
    const expected = explicit.voltage('x');
    expect([...actual.time]).toEqual([...explicit.time]);
    for (let i = 0; i < voltages.length; i++) expect(voltages[i]).toBeCloseTo(expected[i], 8);
    // Native .print tran values interpolated at these four times (relative tolerance 1e-5).
    for (const [time, oracle] of [[0, 1000], [1e-9, 999.999], [1.5e-9, 999.9985], [2e-9, 999.998]]) {
      let i = 0;
      while (i + 1 < actual.time.length && actual.time[i + 1] < time) i++;
      const dt = actual.time[i + 1] - actual.time[i];
      const v = time === actual.time[i] ? voltages[i] : voltages[i] + (voltages[i + 1] - voltages[i]) * (time - actual.time[i]) / dt;
      expect(Math.abs(v - oracle) / Math.abs(oracle)).toBeLessThanOrEqual(1e-5);
    }
  });
});
