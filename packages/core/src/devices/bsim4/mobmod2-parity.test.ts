import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { evaluateBsim4 } from './load.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/mobmod2/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };

describe('BSIM4 MOBMOD=2 ngspice-47 static parity', () => {
  it('matches terminal currents across the original OP/DC matrix', async () => {
    const abs: number[] = [], rel: number[] = [];
    for (const { deck, sha256, plots } of oracle.cases) {
      expect(createHash('sha256').update(deck).digest('hex')).toBe(sha256);
      const result = await simulate(deck);
      for (const plot of plots) {
        const currents = ['Vd', 'Vg', 'Vs', 'Vb'].map(source => plot.analysis === 'op' ? [result.dc!.current(source)] : [...result.dcSweep!.current(source)]);
        for (let i = 0; i < plot.points.length; i++) {
          expect(Math.abs(currents.reduce((sum, values) => sum + values[i], 0))).toBeLessThanOrEqual(1e-12);
        }
      }
      for (const plot of plots) for (const source of ['Vd', 'Vg', 'Vs', 'Vb']) {
        const actual = plot.analysis === 'op' ? [result.dc!.current(source)] : [...result.dcSweep!.current(source)];
        const column = plot.variables.indexOf(`i(${source.toLowerCase()})`);
        expect(column).toBeGreaterThanOrEqual(0);
        expect(actual).toHaveLength(plot.points.length);
        for (const [i, point] of plot.points.entries()) {
          const expected = point[column], error = Math.abs(actual[i] - expected);
          abs.push(error); rel.push(error / Math.max(Math.abs(expected), 1e-30));
          expect(error, `${deck} ${plot.analysis} ${source} ${i}`).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
        }
      }
    }
    const rms = (v: number[]) => Math.sqrt(v.reduce((a, x) => a + x*x, 0) / v.length);
    console.info(JSON.stringify({ cases: oracle.cases.length, samples: abs.length, maxAbs: Math.max(...abs), rmsAbs: rms(abs), maxRel: Math.max(...rel), rmsRel: rms(rel) }));
  });
  it('matches native OP derivatives and finite differences', () => {
    const errors: number[] = [], relative: number[] = [];
    for (const { deck, plots } of oracle.cases) {
      const type = deck.includes('DUT NMOS') ? 1 : -1;
      const large = deck.includes('L=1u');
      const params = deck.includes('EU=1.2') ? { eu: 1.2, ua: 2e-10, uc: -1e-11, ua1: 0, uc1: 0 } : {};
      const model = setupBsim4Model({ type, version: '4.8.2', mobmod: 2, ...params });
      const instance = setupBsim4Instance(model, large ? { l: 1e-6, w: 4e-6, nf: 2, m: 1 } : { l: 0.6e-6, w: 3e-6, nf: 1, m: 3 }, { d: 1, g: 2, s: 0, b: 3 });
      const temp = Number(deck.match(/\.temp ([^\n]+)/)![1]);
      const processed = preprocessBsim4(model, instance, temp + 273.15);
      for (const plot of plots) for (const point of plot.points) {
        const get = (name: string) => point[plot.variables.indexOf(name)];
        const bias = { vgs: type * get('v(g)'), vds: type * get('v(d)'), vbs: type * get('v(b)') };
        const op = evaluateBsim4(processed, model.given, bias);
        for (const key of ['gm', 'gds', 'gmbs'] as const) {
          const native = get(`@m1[${key}]`);
          const error = Math.abs(op[key] * (large ? 1 : 3) - native);
          errors.push(error); relative.push(error / Math.max(Math.abs(native), 1e-30));
          expect(error, `${deck} ${key}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(native));
        }
        for (const [voltage, derivative] of [['vgs', 'gm'], ['vds', 'gds'], ['vbs', 'gmbs']] as const) {
          // A 10 µV central step keeps truncation and roundoff below this 20 ppm plus 1 pS bound.
          const h = 1e-5;
          const hi = evaluateBsim4(processed, model.given, { ...bias, [voltage]: bias[voltage] + h });
          const lo = evaluateBsim4(processed, model.given, { ...bias, [voltage]: bias[voltage] - h });
          const fd = (hi.ids - lo.ids) / (2 * h);
          const analytic = bias.vds < 0 && voltage === 'vds' ? -(op.gds + op.gm + op.gmbs) : op[derivative];
          expect(Math.abs(fd - analytic), `${deck} ${voltage}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(fd));
        }
      }
    }
    const rms = (v: number[]) => Math.sqrt(v.reduce((a, x) => a + x*x, 0) / v.length);
    console.info(JSON.stringify({ derivativeSamples: errors.length, maxAbs: Math.max(...errors), rmsAbs: rms(errors), maxRel: Math.max(...relative), rmsRel: rms(relative) }));
  });
  it('distinguishes the native mobility laws with the same model parameters', async () => {
    const deck = oracle.cases.find(c => c.deck.includes('DUT NMOS') && c.deck.includes('EU=1.2') && c.deck.includes('.temp 27') && c.deck.includes('Vd d 0 0.7'))!.deck;
    const currents = await Promise.all([0, 1, 2].map(async mode => (await simulate(deck.replace('VERSION=4.8.2 MOBMOD=2', `VERSION=4.8.2 MOBMOD=${mode}`))).dc!.current('Vd')));
    expect(Math.abs(currents[2] - currents[0])).toBeGreaterThan(1e-8);
    expect(Math.abs(currents[2] - currents[1])).toBeGreaterThan(1e-8);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n'])('rejects %s explicitly', async analysis => {
    const deck = oracle.cases[0].deck.replace(/\.op[\s\S]*?\.end/, `${analysis}\n.end`);
    await expect(simulate(deck)).rejects.toThrow('MOBMOD=2 is supported only in OP/DC');
  });
});