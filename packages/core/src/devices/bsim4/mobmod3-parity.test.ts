import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

type Plot = { analysis: string; variables: string[]; points: number[][] };
type Case = { deck: string; sha256: string; plots: Plot[] };
const oracle = JSON.parse(readFileSync(new URL('./__fixtures__/mobmod3/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };

describe('BSIM4 MOBMOD=3 ngspice-47 static parity', () => {
  it('matches terminal currents and KCL across OP/DC', async () => {
    const errors: number[] = [];
    let maxKcl = 0;
    for (const { deck, sha256, plots } of oracle.cases) {
      expect(createHash('sha256').update(deck).digest('hex')).toBe(sha256);
      const result = await simulate(deck);
      for (const plot of plots) {
        const currents = ['Vd', 'Vg', 'Vs', 'Vb'].map(source => plot.analysis === 'op' ? [result.dc!.current(source)] : [...result.dcSweep!.current(source)]);
        for (const [j, source] of ['Vd', 'Vg', 'Vs', 'Vb'].entries()) {
          const column = plot.variables.indexOf(`i(${source.toLowerCase()})`);
          expect(column).toBeGreaterThanOrEqual(0);
          expect(currents[j]).toHaveLength(plot.points.length);
          for (const [i, point] of plot.points.entries()) {
            const expected = point[column], error = Math.abs(currents[j][i] - expected);
            errors.push(error);
            expect(error, `${deck} ${plot.analysis} ${source} ${i}`).toBeLessThanOrEqual(1e-10 + 1e-5 * Math.abs(expected));
          }
        }
        for (let i = 0; i < plot.points.length; i++) maxKcl = Math.max(maxKcl, Math.abs(currents.reduce((sum, current) => sum + current[i], 0)));
      }
    }
    const rms = Math.sqrt(errors.reduce((sum, x) => sum + x*x, 0) / errors.length);
    console.info(JSON.stringify({ cases: oracle.cases.length, samples: errors.length, maxAbs: Math.max(...errors), rmsAbs: rms, maxKcl }));
    expect(maxKcl).toBeLessThanOrEqual(1e-10);
  });
});
