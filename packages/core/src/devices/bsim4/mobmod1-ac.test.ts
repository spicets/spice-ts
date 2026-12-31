import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { BSIM4 } from './device.js';

type Case = { pol: string; bias: string; mode: number; deck: string; rows: number[][]; op: number[] };
// Original MIT decks, https://github.com/spicets/spice-ts/issues/3261.
// ngspice-47: https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656, ECL-2.0.
const { cases } = JSON.parse(readFileSync(new URL('./__fixtures__/mobmod1-ac/ngspice-47.json', import.meta.url), 'utf8')) as { cases: Case[] };

describe('BSIM4 MOBMOD=1 quasi-static AC', () => {
  it('matches native common-source voltage and terminal currents', async () => {
    let max = 0, sum = 0, count = 0, maxKcl = 0, currentMax = 0, currentSum = 0, currentCount = 0;
    const losses: string[] = [];
    for (const c of cases) {
      const ac = (await simulate(c.deck)).ac!;
      const vectors = [ac.voltage('d'), ...['Vg', 'Vdd', 'Vs', 'Vb'].map(n => ac.current(n))];
      expect(ac.frequencies).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(ac.frequencies[i] / c.rows[i][0]).toBeCloseTo(1, 12);
        let kr = 0, ki = 0;
        for (let j = 0; j < vectors.length; j++) {
          const point = vectors[j][i];
          const real = point.magnitude * Math.cos(point.phase * Math.PI / 180);
          const imag = point.magnitude * Math.sin(point.phase * Math.PI / 180);
          if (j > 0) { kr += real; ki += imag; }
          for (const [actual, reference] of [[real, c.rows[i][1 + 2 * j]], [imag, c.rows[i][2 + 2 * j]]]) {
            const error = Math.abs(actual - reference);
            max = Math.max(max, error); sum += error * error; count++;
            if (j > 0) { currentMax = Math.max(currentMax, error); currentSum += error * error; currentCount++; }
            if (!(error <= 1e-12 + 2e-5 * Math.abs(reference))) losses.push(`${c.pol} ${c.bias} mode=${c.mode} row=${i} vector=${j}: ${actual} vs ${reference}`);
          }
        }
        maxKcl = Math.max(maxKcl, Math.hypot(kr, ki));
      }
    }
    console.info(JSON.stringify({ decks: cases.length, components: count, maxAbs: max, rmsAbs: Math.sqrt(sum / count), currentMax, currentRms: Math.sqrt(currentSum / currentCount), maxKcl, losses }));
    expect(losses).toEqual([]);
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
  }, 120_000);
  it('matches native static operating points for both mobility modes', async () => {
    for (const c of cases) {
      const dc = (await simulate(c.deck.replace('.ac dec 1 1meg 100meg', '.op'))).dc!;
      for (const [actual, reference] of [[dc.voltage('d'), c.op[1]], [dc.current('Vdd'), c.op[2]]]) {
        expect(Math.abs(actual - reference), `${c.pol} ${c.bias} mode=${c.mode}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference));
      }
      if (c.mode === 1) expect(Math.abs(dc.voltage('d'))).toBeLessThan(c.bias === 'linear' ? 0.15 : 1.8);
    }
  });
  it.each(['TEMPMOD=1', 'TEMPMOD=2', 'TEMPMOD=3', 'RDSMOD=1', 'WPEMOD=1', 'PERMOD=0'])('keeps unvalidated %s combination rejected', async parameter => {
    const deck = cases.find(c => c.mode === 1)!.deck.replace(new RegExp(`${parameter.split('=')[0]}=[01]`), parameter);
    const configured = deck.includes(parameter) ? deck : deck.replace('MOBMOD=1', `MOBMOD=1 ${parameter}`);
    await expect(simulate(configured)).rejects.toThrow(UnsupportedModelParameterError);
  });
  it('exercises the native body-dependent mobility coefficient', async () => {
    const deck = cases.find(c => c.mode === 1 && c.pol === 'n' && c.bias === 'saturation')!.deck;
    const withUc = (await simulate(deck)).ac!.voltage('d')[0].magnitude;
    const withoutUc = (await simulate(deck.replace('UC=-0.0465', 'UC=0'))).ac!.voltage('d')[0].magnitude;
    expect(Math.abs(withUc - withoutUc)).toBeGreaterThan(1e-6);
  });
  it.each(['tran', 'noise'])('retains MOBMOD=1 %s rejection', analysis => {
    const device = new BSIM4('M', [0, 1, -1, -1], { version: '4.8.3', mobmod: 1 }, { l: 1e-6, w: 4e-6 }, 1);
    expect(() => device.assertAnalyses([analysis])).toThrow(UnsupportedModelParameterError);
  });
  it.each([2, 3, 4, 5])('retains MOBMOD=%i AC rejection', mobmod => {
    const device = new BSIM4('M', [0, 1, -1, -1], { version: '4.8.3', mobmod }, { l: 1e-6, w: 4e-6 }, 1);
    expect(() => device.assertAnalyses(['ac'])).toThrow(UnsupportedModelParameterError);
  });
});
