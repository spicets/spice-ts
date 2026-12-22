import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored probe. ngspice-47: ngspice -n -b <deck> prints three rows,
// v(in) = [1m, 2m, 3m] and i(V1) = [-1u, -2u, -3u].
const components = 'V1 in 0 0\nR1 in 0 1k\nI1 aux 0 0\nR2 aux 0 1k';

describe('.dc native literals (#2803)', () => {
  it('matches ngspice-47 sweep voltages and source currents', async () => {
    const result = await simulate(`DC native literal probe
V1 in 0 0
R1 in 0 1k
.dc V1 1m5 3m5 1m5
.print dc v(in) i(V1)
.end`);
    const sweep = result.dcSweep!;
    expect([...sweep.sweepValues]).toEqual([0.001, 0.002, 0.003]);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(sweep.voltage('in')[i] - [0.001, 0.002, 0.003][i])).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(sweep.current('V1')[i] - [-1e-6, -2e-6, -3e-6][i])).toBeLessThanOrEqual(1e-12);
    }
  });

  it.each([['V1', 'I1'], ['I1', 'V1']])('parses primary %s and secondary %s with native suffixes', (first, second) => {
    const analysis = parse(`test\n${components}\n.dc ${first} -1m5 +3m5 1m5 ${second} -2e-3volts +2e-3volts 2mA`).analyses[0];
    expect(analysis).toEqual({ type: 'dc', source: first, start: -0.001, stop: 0.003, step: 0.001,
      secondary: { source: second, start: -0.002, stop: 0.002, step: 0.002 } });
  });

  it('executes nested current and voltage sweeps using native values', async () => {
    const sweep = (await simulate(`test\n${components}\n.dc I1 1m5 3m5 1m5 V1 -1m5 1m5 1m5\n.end`)).dcSweep!;
    expect([...sweep.sweepValues]).toEqual([0.001, 0.002, 0.003, 0.001, 0.002, 0.003, 0.001, 0.002, 0.003]);
    expect([...sweep.secondarySweepValues!]).toEqual([-0.001, -0.001, -0.001, 0, 0, 0, 0.001, 0.001, 0.001]);
  });

  it('keeps expression expansion and RKM resistor values', async () => {
    const sweep = (await simulate(`test\n.param lo=1m hi=3m inc=1m\nV1 in 0 0\nR1 in 0 3k3\n.dc V1 {lo} {hi} {inc}\n.end`)).dcSweep!;
    expect([...sweep.sweepValues]).toEqual([0.001, 0.002, 0.003]);
    expect(sweep.current('V1')[0]).toBeCloseTo(-0.001 / 3300, 15);
  });

  it('keeps malformed sweep literals as structured parse errors', () => {
    expect(() => parse(`test\n${components}\n.dc V1 nope 1 1`)).toThrow(ParseError);
    expect(() => parse(`test\n${components}\n.dc V1 0 1 1 I1 0 bad 1`)).toThrow(ParseError);
  });

  it.each(['0', '1e999'])('rejects zero or nonfinite sweep step %s', async step => {
    await expect(simulate(`test\n${components}\n.dc V1 0 1 ${step}\n.end`)).rejects.toMatchObject({ message: expect.stringMatching(/finite|nonzero/i) });
    await expect(simulate(`test\n${components}\n.dc V1 0 1 1 I1 0 1 ${step}\n.end`)).rejects.toMatchObject({ message: expect.stringMatching(/finite|nonzero/i) });
  });
});
