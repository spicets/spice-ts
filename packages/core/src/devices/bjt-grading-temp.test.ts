import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import { simulate } from '../simulate.js';

// Self-authored MIT decks, stored byte-identically as given to ngspice-47.
// Native temperature law: bjttemp.c lines 132-144, revision a80f6e3e95d51534905b1f23410a951802666656.
const oracle = JSON.parse(readFileSync(new URL('./bjt-grading-temp-oracle.json', import.meta.url), 'utf8')) as {
  deck: string; frequencies: number[]; currents: Record<string, number[][]>;
}[];
const errors: { absolute: number; relative: number }[] = [];

describe('BJT junction grading temperature coefficients', () => {
  it('accepts a public AC deck away from TNOM', async () => {
    const result = await simulate(`BJT grading temperature
.options temp=85
vc c 0 1 ac 1
vb b 0 0.5
ve e 0 0
q1 c b e qm
.model qm NPN(CJE=1p CJC=2p CJS=3p TMJE1=0.002)
.ac dec 1 1k 1Meg
.end`);
    expect(result.ac!.frequencies).toHaveLength(4);
  });

  it('caps effective exponents, restores nominal state, and isolates shared model instances', () => {
    const model = { MJE: 0.4, MJC: 0.5, MJS: 0.6, TMJE1: 0.1, TMJC2: 0.01, TMJS1: 0.1 };
    const a = new BJT('a', [0, 1, 2], model);
    const b = new BJT('b', [0, 1, 2], model);
    for (const temp of [85, 27, -15, 85, 27]) {
      a.setTemperature(temp);
      const dt = temp - 27;
      expect(a.params.MJE).toBeCloseTo(Math.min(0.999, 0.4 * (1 + 0.1 * dt)), 12);
      expect(a.params.MJC).toBeCloseTo(Math.min(0.999, 0.5 * (1 + 0.01 * dt * dt)), 12);
      expect(a.params.MJS).toBeCloseTo(Math.min(0.999, 0.6 * (1 + 0.1 * dt)), 12);
      expect(b.params.MJE).toBe(0.4);
      expect(b.params.MJC).toBe(0.5);
      expect(b.params.MJS).toBe(0.6);
    }
    expect(model.MJE).toBe(0.4);
    const nominalCap = new BJT('cap', [0, 1, 2], { MJE: 1.1, MJC: 1.2, MJS: 1.3 });
    expect([nominalCap.params.MJE, nominalCap.params.MJC, nominalCap.params.MJS]).toEqual([0.999, 0.999, 0.999]);
  });

  it('continues to reject unrelated unsupported temperature laws', () => {
    const device = new BJT('unsupported', [0, 1, 2], { TMJE1: 0.002, TITF1: 0.001 });
    expect(() => device.setTemperature(85)).toThrow(/TITF1/);
  });

  it('exercises both substrate bias branches for each polarity', () => {
    for (const polarity of ['NPN', 'PNP']) {
      for (const bias of ['reverse', 'forward']) {
        const entry = oracle.find(({ deck }) => deck.startsWith(`BJT grading ${polarity} 85 S ${bias} `))!;
        const voltage = (source: string) => Number(entry.deck.match(new RegExp(`^v${source} ${source} 0 ([^ ]+)`, 'm'))![1]);
        const sign = polarity === 'NPN' ? 1 : -1;
        const subs = polarity === 'NPN' ? 1 : -1;
        const substrateConnection = subs === 1 ? voltage('c') : voltage('b');
        const vSub = sign * subs * (voltage('s') - substrateConnection);
        expect(bias === 'reverse' ? vSub < 0 : vSub > 0, `${polarity} ${bias}: ${vSub}`).toBe(true);
      }
    }
  });

  it.each(oracle)('matches ngspice complex currents for $deck', async ({ deck, frequencies, currents }) => {
    const ac = (await simulate(deck)).ac!;
    expect(ac.frequencies).toHaveLength(frequencies.length);
    for (const [i, frequency] of frequencies.entries()) {
      expect(ac.frequencies[i]).toBeCloseTo(frequency, 5);
      for (const source of ['vc', 'vb', 've', 'vs']) {
        const point = ac.current(source)[i];
        const angle = point.phase * Math.PI / 180;
        const parts = [point.magnitude * Math.cos(angle), point.magnitude * Math.sin(angle)];
        for (const [part, actual] of parts.entries()) {
          const reference = currents[source][i][part];
          const absolute = Math.abs(actual - reference);
          errors.push({ absolute, relative: absolute / Math.max(Math.abs(reference), 1e-30) });
          expect(absolute, `${source} component ${part} at ${frequency} Hz`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference));
        }
      }
    }
  });

  afterAll(() => {
    if (!errors.length) return;
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
    const absolute = errors.map(e => e.absolute), relative = errors.map(e => e.relative);
    console.info('Grading temperature parity', { count: errors.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative) });
  });
});
