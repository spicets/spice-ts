import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

describe('saved reactive parameters', () => {
  it('saves temperature-adjusted capacitance and inductance for each DC point', async () => {
    const result = await simulate(`Reactive parameters
V1 out 0 0
R1 load 0 1k
C1 out 0 1u m=2 tc1=0.01 temp=37
L1 out load 1m m=2 tc1=0.01 temp=37
.control
save @c1[cap] @c1[capacitance] @l1[inductance]
dc V1 0 2 1
.endc
.end`);
    const dc = result.control!.runs[0].result.dcSweep!;
    for (const [name, expected] of [['@c1[cap]', 2.2e-6], ['@c1[capacitance]', 2.2e-6], ['@l1[inductance]', 1.1e-3]] as const) {
      const values = dc.deviceVectors.get(name)!;
      expect(values).toHaveLength(3);
      for (const value of values) expect(value).toBeCloseTo(expected, 12);
    }
  });

  it('uses nominal temperature without instance overrides', async () => {
    const result = await simulate(`Nominal reactive parameters
V1 n 0 0
R1 n x 1k
C1 n 0 1u tc1=0.01
L1 x 0 2m tc1=0.01
.control
save @c1[cap] @l1[inductance]
dc V1 0 1 1
.endc
.end`);
    const vectors = result.control!.runs[0].result.dcSweep!.deviceVectors;
    expect([...vectors.get('@c1[cap]')!]).toEqual([1e-6, 1e-6]);
    expect([...vectors.get('@l1[inductance]')!]).toEqual([2e-3, 2e-3]);
  });

  it('does not invent unsupported reactive output vectors', async () => {
    await expect(simulate(`Unsupported reactive parameter
V1 n 0 0
C1 n 0 1u
.control
save @c1[q]
tran 1u 10u
.endc
.end`)).rejects.toThrow(/unsupported saved device vector/i);
  });

  // Self-authored MIT deck. ngspice-47 produced identical constants at all
  // three DC points and all 59 adaptive transient points (wrdata, numdgt=16).
  it('saves mixed-case, reversed and temperature-adjusted vectors in DC and transient', async () => {
    const result = await simulate(`Reactive oracle self-authored MIT
.options temp=47
V1 out 0 0
R1 load 0 1k
C1 out 0 1u m=2 tc1=0.01 temp=37
C2 0 out 3u m=3 tc1=0.01 dtemp=5
C3 out 0 4u
C4 out 0 5u tc1=0.01
L1 out load 1m m=2 tc1=0.01 temp=37
R2 out load2 1k
L2 0 load2 2m m=4 tc1=0.01 dtemp=5
.control
save @C1[CAP] @c1[capacitance] @c2[cap] @c3[cap] @c4[cap] @L1[INDUCTANCE] @l2[inductance]
dc V1 0 2 1
tran 100u 1m
.endc
.end`);
    const dc = result.control!.runs[0].result.dcSweep!;
    const tran = result.control!.runs[1].result.transient!;
    const references = [
      ['@c1[cap]', 2.2e-6], ['@c1[capacitance]', 2.2e-6],
      ['@c2[cap]', 1.125e-5], ['@c3[cap]', 4e-6], ['@c4[cap]', 6e-6],
      ['@l1[inductance]', 1.1e-3], ['@l2[inductance]', 2.5e-3],
    ] as const;
    expect([...dc.sweepValues]).toEqual([0, 1, 2]);
    expect(tran.time[0]).toBe(0);
    expect(tran.time.at(-1)).toBeCloseTo(1e-3, 12);
    for (const [name, reference] of references) {
      for (const [vectors, length] of [[dc.deviceVectors, dc.sweepValues.length], [tran.deviceVectors, tran.time.length]] as const) {
        const values = vectors.get(name)!;
        expect(values).toHaveLength(length);
        for (const value of values) {
          expect(Number.isFinite(value)).toBe(true);
          // corpus-f: 1% of reference peak, with a 1e-12 generic peak floor.
          expect(Math.abs(value - reference)).toBeLessThanOrEqual(0.01 * Math.max(1e-12, Math.abs(reference)));
        }
      }
    }
  });
});
