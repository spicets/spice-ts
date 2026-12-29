import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';
import { evaluateBsim4 } from './load.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/mobmod1/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };

describe('BSIM4 MOBMOD=1 ngspice-47 static parity', () => {
  it('matches terminal currents across the original OP/DC matrix', async () => {
    const abs: number[] = [], rel: number[] = [];
    for (const { deck, sha256, plots } of oracle.cases) {
      expect(createHash('sha256').update(deck).digest('hex')).toBe(sha256);
      const result = await simulate(deck);
      for (const plot of plots) for (const source of ['Vd', 'Vg', 'Vs', 'Vb']) {
        const actual = plot.analysis === 'op' ? [result.dc!.current(source)] : [...result.dcSweep!.current(source)];
        const column = plot.variables.indexOf(`i(${source.toLowerCase()})`);
        expect(column).toBeGreaterThanOrEqual(0);
        expect(actual).toHaveLength(plot.points.length);
        for (const [i, point] of plot.points.entries()) {
          const expected = point[column], error = Math.abs(actual[i] - expected);
          abs.push(error); rel.push(error / Math.max(Math.abs(expected), 1e-30));
          expect(error, `${deck} ${plot.analysis} ${source} ${i}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(expected));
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
      const model = setupBsim4Model({ type, version: '4.8.2', mobmod: 1, ua: 1e-9, ub: 1e-19, uc: -0.0465, ua1: 4.31e-9, ub1: -7.61e-18, uc1: -0.056 });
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
});
