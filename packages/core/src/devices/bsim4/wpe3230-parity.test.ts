import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { BSIM4 } from './device.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/wpe3230/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };
const sources = ['Vd', 'Vg', 'Vs', 'Vb'];

describe('BSIM4 explicit WPE native static parity', () => {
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
    const original = `WPE original bias
Vd d 0 0.8
Vg g 0 0.9
Vs s 0 0
Vb b 0 -0.2
M1 d g s b nch l=1u w=2u sca=0.1 scb=0.2 scc=0.3
.model nch nmos level=54 version=4.8.2 wpemod=1 web=0.5 wec=0.25 kvth0we=0 k2we=0 ku0we=VALUE
.op
.end`;
    const a = (await simulate(original.replace('VALUE', '0'))).dc!.current('Vd');
    const b = (await simulate(original.replace('VALUE', '0.1'))).dc!.current('Vd');
    expect(a).toBe(b);
    expect(Math.abs(a - -1.7762894172420861e-4)).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(a));
  });
  it('isolates model and instance parameters, defaults, weighting and multiplier', async () => {
    const nodes = { d: 1, g: 2, s: 0, b: 3 };
    const one = setupBsim4Model({ wpemod: 1, web: 0.5, wec: 0.25, kvth0we: 0.1, k2we: 0.01 });
    const two = setupBsim4Model({ wpemod: 1 });
    const run = (model: typeof one, params: Record<string, number>) => preprocessBsim4(model, setupBsim4Instance(model, params, nodes));
    const baseline = run(one, {}), zero = run(one, { sca: 0, scb: 0, scc: 0 });
    const weighted = run(one, { sca: 0.1, scb: 0.2, scc: 0.3 });
    expect(zero.instance.vth0).toBe(baseline.instance.vth0);
    expect(weighted.instance.vth0 - baseline.instance.vth0).toBeCloseTo(0.0275, 14);
    expect(weighted.instance.k2 - baseline.instance.k2).toBeCloseTo(0.00275, 14);
    expect(run(two, { sca: 0.1, scb: 0.2, scc: 0.3 }).instance.vth0).toBe(baseline.instance.vth0);
    expect(run(one, { sca: 0.1, scb: 0.2, scc: 0.3 }).instance.vth0).toBe(weighted.instance.vth0);
    const deck = oracle.cases[0].deck;
    const single = (await simulate(deck)).dc!.current('Vd');
    const triple = (await simulate(deck.replace('M1 d g s b DUT ', 'M1 d g s b DUT M=3 '))).dc!.current('Vd');
    expect(Math.abs(triple - 3 * single)).toBeLessThanOrEqual(1e-12);
  });
  it.each(['lkvth0we', 'wkvth0we', 'pkvth0we', 'lk2we', 'wk2we', 'pk2we', 'lku0we', 'wku0we', 'pku0we'])('rejects WPE bin %s', key => {
    expect(() => setupBsim4Model({ wpemod: 1, [key]: 1 })).toThrow(UnsupportedModelParameterError);
  });
  it('rejects SC distance and unsupported network combinations', () => {
    const nodes = { d: 1, g: 2, s: 0, b: 3 };
    const model = setupBsim4Model({ wpemod: 1 });
    expect(() => setupBsim4Instance(model, { sc: 1e-6 }, nodes)).toThrow(UnsupportedModelParameterError);
    for (const mobmod of [2, 3, 4, 5]) expect(() => setupBsim4Model({ wpemod: 1, mobmod })).toThrow(UnsupportedModelParameterError);
    for (const key of ['rbodymod', 'rgatemod']) expect(() => setupBsim4Model({ wpemod: 1, [key]: 1 })).toThrow(UnsupportedModelParameterError);
    for (const key of ['rbodymod', 'rgatemod']) expect(() => setupBsim4Instance(model, { [key]: 1 }, nodes)).toThrow(UnsupportedModelParameterError);
  });
  it('keeps WPE derivatives finite and instances isolated', () => {
    for (const polarity of [1, -1] as const) {
      const make = (sca: number, kvth0we: number) => new BSIM4('M', [0, 1, 2, 3],
        { level: 54, wpemod: 1, kvth0we, k2we: 0.01, web: 0.5, wec: 0.25 },
        { l: 1e-6, w: 2e-6, sca, scb: 0.2, scc: 0.3 }, polarity);
      const a = make(0.1, 0.1), b = make(0.3, 0.2);
      for (const vds of [0.2, 0.7, -0.2]) for (const vgs of [0.4, 0.8, 1.2]) {
        const bias = { vds, vgs, vbs: -0.2 };
        const before = a.evaluate(bias), other = b.evaluate(bias), after = a.evaluate(bias);
        for (const op of [before, other, after]) for (const x of [op.ids, op.gm, op.gds, op.gmbs]) expect(Number.isFinite(x)).toBe(true);
        expect(after.ids).toBe(before.ids);
        expect(other.ids).not.toBe(before.ids);
      }
    }
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n', '.noise v(d) Vg dec 2 1k 10k'])('rejects dynamic WPE in %s', async analysis => {
    const deck = oracle.cases[0].deck.replace(/\.op[\s\S]*?\.end/, `${analysis}\n.end`);
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});
