import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/wpe-mobmod1/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };
const sources = ['Vd', 'Vg', 'Vs', 'Vb'];

describe('BSIM4 WPE MOBMOD1 native static parity', () => {
  it('matches ngspice-47 terminal currents and KCL at aligned OP/DC samples', async () => {
    const errors: number[] = [], relative: number[] = [], losses: string[] = [];
    let maxKcl = 0;
    for (const { deck, sha256, plots } of oracle.cases) {
      expect(createHash('sha256').update(deck).digest('hex')).toBe(sha256);
      const result = await simulate(deck);
      for (const plot of plots) {
        const currents = sources.map(source => plot.analysis === 'op' ? [result.dc!.current(source)] : [...result.dcSweep!.current(source)]);
        for (const [i, point] of plot.points.entries()) {
          maxKcl = Math.max(maxKcl, Math.abs(currents.reduce((sum, values) => sum + values[i], 0)));
          for (const [j, source] of sources.entries()) {
            const column = plot.variables.indexOf(`i(${source.toLowerCase()})`);
            expect(column).toBeGreaterThanOrEqual(0);
            expect(currents[j]).toHaveLength(plot.points.length);
            const reference = point[column], error = Math.abs(currents[j][i] - reference);
            errors.push(error); relative.push(error / Math.max(Math.abs(reference), 1e-30));
            if (!Number.isFinite(error) || error > 1e-12 + 2e-5 * Math.abs(reference)) losses.push(`${sha256} ${plot.analysis} ${source} ${i}: actual=${currents[j][i]} reference=${reference}`);
          }
        }
      }
    }
    const rms = (v: number[]) => Math.sqrt(v.reduce((a, x) => a + x * x, 0) / v.length);
    console.info(JSON.stringify({ cases: oracle.cases.length, samples: errors.length, maxAbs: Math.max(...errors), rmsAbs: rms(errors), maxRel: Math.max(...relative), rmsRel: rms(relative), maxKcl, losses }));
    expect(oracle.cases).toHaveLength(96);
    expect(errors).toHaveLength(2688);
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
    expect(losses).toEqual([]);
  });
  it('matches independent threshold and body controls, and the KU0WE native overwrite', async () => {
    for (let n = 0; n < oracle.cases.length; n += 4) {
      const group = oracle.cases.slice(n, n + 4);
      const native = group.map(item => {
        const plot = item.plots.find(p => p.analysis === 'op')!;
        return plot.points[0][plot.variables.indexOf('i(vd)')];
      });
      const actual = await Promise.all(group.map(async item => (await simulate(item.deck)).dc!.current('Vd')));
      expect(native[0]).not.toBe(native[3]);
      expect(native[1]).not.toBe(native[3]);
      expect(actual[0]).not.toBe(actual[3]);
      expect(actual[1]).not.toBe(actual[3]);
      expect(native[2]).toBe(native[3]);
      expect(actual[2]).toBe(actual[3]);
    }
  });
  it('scales all terminal currents with M and accepts explicit SC=0', async () => {
    for (const index of [0, 48]) {
      const deck = oracle.cases[index].deck;
      const one = await simulate(deck.replace('M=1', 'M=1 SC=0'));
      const three = await simulate(deck.replace('M=1', 'M=3 SC=0'));
      for (const source of sources) {
        expect(Math.abs(three.dc!.current(source) - 3 * one.dc!.current(source))).toBeLessThanOrEqual(1e-12);
      }
    }
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n', '.noise v(d) Vg dec 2 1k 10k'])('rejects dynamic WPE MOBMOD1 in %s', async analysis => {
    const deck = oracle.cases[0].deck.replace(/\.op[\s\S]*?\.end/, `${analysis}\n.end`);
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});
