import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('.dc native literals (#2803)', () => {
  it('matches ngspice-47 sweep voltages and source currents', async () => {
    const result = await simulate(`DC native literal probe
V1 in 0 0
R1 in 0 1k
.dc V1 1m5 3m5 1m5
.print dc v(in) i(V1)
.end`);
    const sweep = result.dcSweep!;
    console.log('probe rows', [...sweep.sweepValues], [...sweep.voltage('in')], [...sweep.current('V1')]);
    expect([...sweep.sweepValues]).toEqual([0.001, 0.002, 0.003]);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(sweep.voltage('in')[i] - [0.001, 0.002, 0.003][i])).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(sweep.current('V1')[i] - [-1e-6, -2e-6, -3e-6][i])).toBeLessThanOrEqual(1e-12);
    }
  });
});
