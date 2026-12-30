import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/permod0/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };
const sources = ['Vd', 'Vg', 'Vs', 'Vb'];

describe('BSIM4 PERMOD=0 native static perimeter', () => {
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
    expect(oracle.cases).toHaveLength(32);
    expect(errors).toHaveLength(896);
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
    expect(losses).toEqual([]);
  });
  it('distinguishes explicit perimeters in native and spice-ts output', async () => {
    const [zero, one] = oracle.cases.slice(0, 2);
    const native = (c: Case) => { const p = c.plots.find(plot => plot.analysis === 'op')!; return p.points[0][p.variables.indexOf('i(vb)')]; };
    expect(Math.abs(native(zero) - native(one))).toBeGreaterThan(1e-9);
    const a = await simulate(zero.deck), b = await simulate(one.deck);
    expect(Math.abs(a.dc!.current('Vb') - b.dc!.current('Vb'))).toBeGreaterThan(1e-9);
  });
  it('isolates models and omitted versus explicitly zero perimeters', () => {
    const nodes = { d: 1, g: 2, s: 0, b: 3 };
    const zero = setupBsim4Model({ permod: 0, dmcg: 1e-7, dmci: 2e-7 });
    const one = setupBsim4Model({ permod: 1, dmcg: 1e-7, dmci: 2e-7 });
    const run = (model: typeof zero, geometry: Record<string, number>) => preprocessBsim4(model, setupBsim4Instance(model, { l: 1e-6, w: 4e-6, nf: 2, ...geometry }, nodes));
    expect(run(zero, { ps: 8e-6 }).instance.Pseff).toBe(8e-6);
    expect(run(one, { ps: 8e-6 }).instance.Pseff).toBeCloseTo(4e-6, 12);
    expect(run(zero, {}).instance.Pseff).toBe(run(one, {}).instance.Pseff);
    expect(run(zero, { ps: 0 }).instance.Pseff).toBe(0);
    expect(run(zero, { pd: 9e-6 }).instance.Pdeff).toBe(9e-6);
    expect(run(one, { pd: 9e-6 }).instance.Pdeff).toBeCloseTo(5e-6, 12);
    expect(run(zero, { pd: 0 }).instance.Pdeff).toBe(0);
    expect(run(zero, { ps: 8e-6 }).instance.Pseff).toBe(8e-6);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n', '.noise v(d) Vg dec 2 1k 10k'])('rejects unported %s', async analysis => {
    const deck = oracle.cases[0].deck.replace(/\.op[\s\S]*?\.end/, `${analysis}\n.end`);
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
    await expect(simulate(deck)).rejects.toThrow('PERMOD=0 is supported only in OP/DC');
  });
  it.each([-1, 2])('rejects PERMOD=%i', permod => {
    expect(() => setupBsim4Model({ permod })).toThrow(UnsupportedModelParameterError);
  });
});
