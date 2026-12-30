import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { evaluateBsim4 } from './load.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/mobmod5/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };

describe('BSIM4 MOBMOD=5 ngspice-47 static parity', () => {
  it('matches terminal currents across the original OP/DC matrix', async () => {
    const abs: number[] = [], rel: number[] = [], losses: string[] = [];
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
          if (!Number.isFinite(error) || error > Math.max(1e-12, 1e-6 * Math.abs(expected))) losses.push(`${sha256} ${plot.analysis} ${source} ${i}: actual=${actual[i]} reference=${expected} error=${error}`);
        }
      }
    }
    expect(oracle.cases).toHaveLength(32);
    expect(abs).toHaveLength(896);
    const rms = (v: number[]) => Math.sqrt(v.reduce((a, x) => a + x*x, 0) / v.length);
    console.info(JSON.stringify({ cases: oracle.cases.length, samples: abs.length, maxAbs: Math.max(...abs), rmsAbs: rms(abs), maxRel: Math.max(...rel), rmsRel: rms(rel), losses }));
    expect(losses).toEqual([]);
  });
  it('matches analytic derivatives to finite differences', () => {
    for (const { deck, plots } of oracle.cases) {
      const type = deck.includes('DUT NMOS') ? 1 : -1;
      const large = deck.includes('L=1u');
      const params = deck.includes('UA=2e-10') ? { ua: 2e-10, ub: 2e-19, uc: -0.035, ud: 1e16, ua1: 0, uc1: -0.02 } : {};
      const model = setupBsim4Model({ type, version: '4.8.2', mobmod: 5, ...params });
      const instance = setupBsim4Instance(model, large ? { l: 1e-6, w: 4e-6, nf: 2, m: 1 } : { l: 0.6e-6, w: 3e-6, nf: 1, m: 3 }, { d: 1, g: 2, s: 0, b: 3 });
      const temp = Number(deck.match(/\.temp ([^\n]+)/)![1]);
      const processed = preprocessBsim4(model, instance, temp + 273.15);
      for (const plot of plots) for (const point of plot.points) {
        const get = (name: string) => point[plot.variables.indexOf(name)];
        const bias = { vgs: type * get('v(g)'), vds: type * get('v(d)'), vbs: type * get('v(b)') };
        const op = evaluateBsim4(processed, model.given, bias);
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
  });
  it.each([[1, 1.67], [-1, 1.0]])('uses native mode 5 defaults for type %i', (type, eu) => {
    const { values } = setupBsim4Model({ type, version: '4.8.2', mobmod: 5 });
    expect({ ua: values.ua, ub: values.ub, uc: values.uc, ud: values.ud, eu: values.eu }).toEqual({ ua: 1e-9, ub: 1e-19, uc: -0.0465, ud: 0, eu });
  });
  it('distinguishes the native mobility laws with the same model parameters', async () => {
    const deck = oracle.cases.find(c => c.deck.includes('DUT NMOS') && c.deck.includes('UA=2e-10') && c.deck.includes('.temp 27') && c.deck.includes('Vd d 0 0.7'))!.deck;
    const currents = await Promise.all([0, 1, 2, 4, 5].map(async mode => (await simulate(deck.replace('VERSION=4.8.2 MOBMOD=5', `VERSION=4.8.2 MOBMOD=${mode}`))).dc!.current('Vd')));
    expect(Math.abs(currents[4] - currents[0])).toBeGreaterThan(1e-8);
    expect(Math.abs(currents[4] - currents[1])).toBeGreaterThan(1e-8);
    expect(Math.abs(currents[4] - currents[2])).toBeGreaterThan(1e-8);
    expect(Math.abs(currents[4] - currents[3])).toBeGreaterThan(1e-8);
  });
  it.each([3, 6, 7])('keeps MOBMOD=%i unsupported', mobmod => {
    expect(() => setupBsim4Model({ mobmod })).toThrow(UnsupportedModelParameterError);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n', '.noise v(d) Vg dec 2 1k 10k'])('rejects %s explicitly', async analysis => {
    const deck = oracle.cases[0].deck.replace(/\.op[\s\S]*?\.end/, `${analysis}\n.end`);
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
    await expect(simulate(deck)).rejects.toThrow('MOBMOD=5 is supported only in OP/DC');
  });
});