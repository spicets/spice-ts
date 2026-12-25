import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT decks. ngspice-47, numdgt=17, two identical runs per case.
const cases = [
  { attrs: '', opts: '', gmin: 1e-12, reference: [
    1.00043612889208583e-12, 1.00697806227337262e-12, 1.38662408996838282e-12,
    1.94661347020215259e-11, 8.82988835359663247e-10, 4.21269954100701423e-8,
    2.01204403064175474e-6, 9.61002146031735883e-5, 4.58998685214103298e-3,
  ] },
  { attrs: 'area=2 m=3', opts: '.temp 50\n.options gmin=1e-8', gmin: 1e-8, reference: [
    1.00000864369706584e-8, 1.00013829915305235e-8, 1.00570309150943375e-8,
    1.20686615901463368e-8, 8.50358076399115765e-8, 2.73174649299479289e-6,
    9.87349182107711637e-5, 3.58102296384847467e-3, 1.29892787625535050e-1,
  ] },
];

function deck(attrs: string, opts: string, analysis: string): string {
  return `MIT self-authored diode oracle
V1 in 0 0
D1 in 0 dm ${attrs}
.model dm D(IS=1e-14 N=1)
${opts}
.save @d1[gd]
${analysis}
.end`;
}

describe('saved diode junction conductance', () => {
  it.each(cases)('matches native nine-point DC sweep with $attrs', async ({ attrs, opts, reference }) => {
    const result = await simulate(deck(attrs, opts, '.dc v1 -0.2 0.6 0.1'));
    const values = result.dcSweep!.deviceVectors.get('@d1[gd]');
    expect(values).toHaveLength(reference.length);
    for (const [i, expected] of reference.entries()) {
      expect(Number.isFinite(values![i])).toBe(true);
      expect(Math.abs(values![i] - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected)));
    }
    expect(result.dcSweep!.deviceVectors.has('@d1[id]')).toBe(false);
  });

  it('agrees with the analytic forward junction derivative', async () => {
    const result = await simulate(deck('', '', '.dc v1 0 0.6 0.1'));
    const values = result.dcSweep!.deviceVectors.get('@d1[gd]')!;
    const vt = (1.38064852e-23 / 1.60217662e-19) * (27 + 273.15);
    for (let i = 0; i < values.length; i++) {
      const expected = 1e-14 / vt * Math.exp((i * 0.1) / vt) + 1e-12;
      expect(Math.abs(values[i] - expected)).toBeLessThanOrEqual(1e-12 + 1e-5 * expected);
    }
  });

  it('does not expose unrequested or unsupported conductance', async () => {
    const noSave = await simulate(deck('', '', '.op').replace('.save @d1[gd]', ''));
    expect(noSave.dc!.deviceVectors.has('@d1[gd]')).toBe(false);
    for (const analysis of ['.op', '.dc v1 0 0.1 0.1']) {
      const rs = await simulate(deck('', '', analysis).replace('D(IS=1e-14 N=1)', 'D(IS=1e-14 N=1 RS=10)'));
      expect((rs.dc ?? rs.dcSweep)!.deviceVectors.has('@d1[gd]')).toBe(false);
    }
  });

  it('saves an OP scalar, without state leaking between simulations', async () => {
    const input = deck('', '', '.op');
    const first = await simulate(input);
    const scaled = await simulate(deck('area=2 m=3', '.temp 50\n.options gmin=1e-8', '.op'));
    expect(Math.abs(scaled.dc!.deviceVectors.get('@d1[gd]')![0] - cases[1].reference[2])).toBeLessThan(1e-13);
    const second = await simulate(input);
    const value = first.dc!.deviceVectors.get('@d1[gd]');
    expect(value).toHaveLength(1);
    expect(Math.abs(value![0] - cases[0].reference[2])).toBeLessThan(1e-17);
    expect(second.dc!.deviceVectors.get('@d1[gd]')).toEqual(value);
    expect(first.dc!.deviceVectors.has('@d1[id]')).toBe(false);
  });

  it('uses the effective API gmin for a live control query', async () => {
    const input = deck('', '', `.control\nop\nlet z = @d1[gd]\necho gd $&z\n.endc`).replace('.save @d1[gd]', '');
    const result = await simulate(input, { deviceGmin: 1e-8 });
    expect(Number(result.control!.output[0].split(' ')[1])).toBeCloseTo(1.0000386624089969e-8, 13);
  });

  it('reads the final temperature sweep conductance when area depends on temper', async () => {
    const input = deck('area={temper}', '', `.control\ndc temp 27 50 23\nlet z = @d1[gd]\necho gd $&z\n.endc`)
      .replace('V1 in 0 0', 'V1 in 0 0.1').replace('.save @d1[gd]', '');
    const result = await simulate(input);
    expect(Number(result.control!.output[0].split(' ')[1])).toBeCloseTo(1.72398e-8, 13);
  });

  it('does not read restored conductance when the final temperature point is unsupported', async () => {
    const input = deck('pj={temper-27}', '', `.control\ndc temp 27 50 23\nlet z = @d1[gd]\necho gd $&z\n.endc`)
      .replace('V1 in 0 0', 'V1 in 0 0.1').replace('.save @d1[gd]', '');
    const result = await simulate(input);
    expect(result.control!.output.join('\n')).not.toContain('1.94661e-11');
    expect(result.warnings?.map(warning => warning.message).join('\n')).toContain('no such vector');
  });

  it('reads the final temperature sweep point without an explicit save', async () => {
    const input = deck('', '', `.control\ndc temp 27 50 23\nlet z = @d1[gd]\necho gd $&z\n.endc`).replace('.save @d1[gd]', '');
    const result = await simulate(input);
    expect(Number(result.control!.output[0].split(' ')[1])).toBeCloseTo(1.050515251572276e-11, 16);
  });
});
