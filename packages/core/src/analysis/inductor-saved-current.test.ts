import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored RL decks, freely reusable. Reference: ngspice-47, identical
// circuit and analysis cards; `.control run; linearize @l1[i]; wrdata ...`.
// Transient reference is sampled on the 100 us linearized grid.
const transientReference = [
  0, 5.667419619804341e-5, 1.508215478683976e-4, 2.500964972735242e-4,
  3.500118781538657e-4, 4.500013951828085e-4, 5.500001717374533e-4,
  6.500000201719183e-4, 7.500000024830241e-4, 8.500000002916510e-4,
  9.500000000345300e-4, 9.373898628731440e-4, 8.483456088317519e-4,
  7.498176793406415e-4, 6.499760803799681e-4, 5.499973639602408e-4,
  4.499996541638804e-4, 3.499999618874481e-4, 2.499999949998099e-4,
  1.499999994489581e-4, 4.999999993152750e-5,
];

function interpolate(time: ArrayLike<number>, values: ArrayLike<number>, at: number): number {
  let i = 1;
  while (i < time.length - 1 && time[i] < at) i++;
  const fraction = (at - time[i - 1]) / (time[i] - time[i - 1]);
  return values[i - 1] + fraction * (values[i] - values[i - 1]);
}

describe('inductor saved current', () => {
  it.each([['n 0', 1], ['0 n', -1]])('saves DC current with orientation %s and multiplicity', async (nodes, sign) => {
    const result = await simulate(`RL sweep
.option savecurrents
V1 in 0 0
R1 in n 1k
L1 ${nodes} 1m m=2
.dc V1 0 2 1
.end`);
    const sweep = result.dcSweep!;
    const saved = sweep.deviceVectors.get('@l1[i]')!;
    expect(saved).toHaveLength(3);
    saved.forEach((value, i) => {
      expect(Math.abs(value - sweep.current('L1')[i])).toBeLessThanOrEqual(1e-12);
      // ngspice-47 identical DC deck: [0, +/-0.001, +/-0.002] A.
      expect(Math.abs(value - sign * i * 0.001) / 0.002).toBeLessThan(0.01);
      expect(Math.abs(value * sign + sweep.current('V1')[i])).toBeLessThan(1e-10);
    });
  });

  it('saves complete transient vectors and matches the ngspice RL waveform', async () => {
    const result = await simulate(`RL transient
.option savecurrents
V1 in 0 PWL(0 0 1m 1 2m 0)
R1 in n 1k
L1 n 0 100m m=2
.tran 100u 2m
.end`);
    const tran = result.transient!;
    const saved = tran.deviceVectors.get('@l1[i]')!;
    expect(saved).toHaveLength(tran.time.length);
    saved.forEach((value, i) => {
      expect(Math.abs(value - tran.current('L1')[i])).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(value + tran.current('V1')[i])).toBeLessThan(1e-10);
    });
    const peak = Math.max(1e-10, ...transientReference.map(Math.abs));
    const errors = transientReference.map((reference, i) =>
      Math.abs(interpolate(tran.time, saved, i * 0.0001) - reference) / peak);
    expect(Math.max(...errors)).toBeLessThan(0.01);
  });

  it('honors explicit saves and does not save currents by default', async () => {
    const deck = 'RL sweep\nV1 in 0 0\nR1 in n 1k\nL1 n 0 1m\n.dc V1 0 2 1\n.end';
    expect((await simulate(deck)).dcSweep!.deviceVectors.size).toBe(0);
    const explicit = deck.replace('.dc', '.save @l1[i]\n.dc').replace('.end', '.control\nrun\n.endc\n.end');
    const sweep = (await simulate(explicit)).control!.runs[0].result.dcSweep!;
    expect([...sweep.deviceVectors.get('@l1[i]')!]).toEqual([...sweep.current('L1')]);
  });

  it('saves capacitor current alongside inductor current', async () => {
    const result = await simulate('currents\n.option savecurrents\nV1 in 0 0\nR1 in n 1k\nL1 n 0 1m\nC1 n 0 1n\n.dc V1 0 1 1\n.end');
    expect([...result.dcSweep!.deviceVectors.get('@c1[i]')!]).toEqual([0, 0]);
  });
});
