// SPDX-License-Identifier: MIT
// Self-authored decks. ngspice-47: ngspice -b, .control set numdgt=15,
// run, print v(d) v(g) i(v1). Identical device cards and .tran UIC.
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (fields: string) => `JFET repeated IC
V1 v 0 5
R1 v d 1k
RG g 0 10k
J1 d g 0 JM ${fields}
.model JM NJF CGS=1n CGD=0.5n
.tran 0.1u 1u uic
.end`;

const cases = [
  ['IC=1,-0.5 IC=2,-1', 'IC=2,-1', 'IC=1,-0.5', [
    [1e-10, 2.001583416382636, -0.999576000325711, -0.00299841658361736],
    [2e-10, 2.003166046908290, -0.999152287350844, -0.00299683395309171],
    [4e-10, 2.006329859395646, -0.998305479276682, -0.00299367014060435],
  ]],
  ['IC 2,-1 IC=1,-0.5', 'IC=1,-0.5', 'IC=2,-1', [
    [1e-10, 1.001672445379307, -0.499528752857431, -0.00399832755462069],
    [2e-10, 1.003344251316802, -0.499057822162110, -0.00399665574868320],
    [4e-10, 1.006686798597405, -0.498116667062565, -0.00399331320140260],
  ]],
] as const;

describe('repeated JFET IC', () => {
  it.each(cases)('uses the final vector for %s', async (fields, final, first, oracle) => {
    expect(parse(deck(fields)).toNetlist()).toContain(final);
    const actual = (await simulate(deck(fields))).transient!;
    const baseline = (await simulate(deck(final))).transient!;
    const earlier = (await simulate(deck(first))).transient!;
    expect(Array.from(actual.time)).toEqual(Array.from(baseline.time));
    const series = [actual.voltage('d'), actual.voltage('g'), actual.current('V1')];
    const baselineSeries = [baseline.voltage('d'), baseline.voltage('g'), baseline.current('V1')];
    for (const [j, values] of series.entries()) {
      expect(Array.from(values)).toEqual(Array.from(baselineSeries[j]));
    }
    expect(Math.abs(series[0][0] - earlier.voltage('d')[0])).toBeGreaterThan(0.1);
    expect(Math.abs(series[1][0] - earlier.voltage('g')[0])).toBeGreaterThan(0.1);
    for (const [time, ...expected] of oracle) {
      const i = Array.from(actual.time).findIndex(t => t >= time);
      expect(i).toBeGreaterThanOrEqual(0);
      for (const [j, values] of series.entries()) {
        const value = i === 0 ? values[0] : values[i - 1] + (time - actual.time[i - 1]) / (actual.time[i] - actual.time[i - 1]) * (values[i] - values[i - 1]);
        expect(Math.abs(value - expected[j])).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected[j]));
        console.info(JSON.stringify({ fields, time, quantity: ['v(d)', 'v(g)', 'i(v1)'][j], native: expected[j], actual: value }));
      }
    }
  });

  it.each(['IC= IC=2,-1', 'IC=bad,-1 IC=2,-1', 'IC=1,-0.5 IC=', 'IC=1,-0.5 IC=2,nope', 'IC=1,-0.5,3 IC=2,-1', 'IC=1,-0.5 IC=2,-1,3'])
  ('rejects malformed %s with line context', async fields => {
    await expect(simulate(deck(fields))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 5, context: `J1 d g 0 JM ${fields.replaceAll(',', ' ').replace('IC= IC=', 'IC=IC=')}`,
    });
  });

  it('retains scalar precedence and other instance settings', async () => {
    const repeated = 'AREA=1 AREA=2 M=1 M=3 TEMP=25 TEMP=40 DTEMP=5 OFF IC=1,-0.5 IC=2,-1';
    const final = 'AREA=2 M=3 TEMP=40 DTEMP=5 OFF IC=2,-1';
    const a = (await simulate(deck(repeated))).transient!;
    const b = (await simulate(deck(final))).transient!;
    expect(Array.from(a.time)).toEqual(Array.from(b.time));
    expect(Array.from(a.voltage('d'))).toEqual(Array.from(b.voltage('d')));
    expect(Array.from(a.voltage('g'))).toEqual(Array.from(b.voltage('g')));
    expect(parse(deck(repeated)).toNetlist()).toContain('IC=2,-1');
  });
});
