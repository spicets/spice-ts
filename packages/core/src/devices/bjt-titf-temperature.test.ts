import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import { simulate } from '../simulate.js';
import type { StampContext } from './device.js';

const oracle = JSON.parse(readFileSync(new URL('./bjt-titf-oracle.json', import.meta.url), 'utf8')) as {
  deck: string; frequencies: number[]; currents: Record<string, number[][]>;
}[];
const errors: { absolute: number; relative: number }[] = [];

describe('BJT ITF temperature coefficients', () => {
  it('accepts a public AC simulation away from nominal temperature', async () => {
    const result = await simulate(`BJT ITF temperature
.options temp=85
vc c 0 1 ac 1
vb b 0 0.7
ve e 0 0
q1 c b e qm
.model qm NPN(IS=1e-15 BF=100 TF=1n XTF=2 ITF=1m TITF1=0.002 TITF2=0.00001)
.ac dec 1 1k 1Meg
.end`);
    expect(result.ac!.frequencies).toHaveLength(4);
  });

  it('adjusts ITF from its nominal value and restores it', () => {
    const device = new BJT('Q1', [0, 1, 2], { ITF: 1e-3, TITF1: 0.002, TITF2: 0.00001 });
    device.setTemperature(85);
    expect(device.params.ITF).toBeCloseTo(1e-3 * (1 + 0.002 * 58 + 0.00001 * 58 * 58), 14);
    device.setTemperature(27);
    expect(device.params.ITF).toBe(1e-3);
  });

  it('uses instance temperature precedence and isolates model state', () => {
    const model = { ITF: 1e-3, TITF1: 0.002, TITF2: 0.00001, TNOM: 20 };
    const a = new BJT('a', [0, 1, 2], model, { TEMP: 85, DTEMP: 12 });
    const b = new BJT('b', [0, 1, 2], model, { DTEMP: 10 });
    const scaled = (temp: number) => 1e-3 * (1 + 0.002 * (temp - 20) + 0.00001 * (temp - 20) ** 2);
    expect(a.params.ITF).toBeCloseTo(scaled(85), 14);
    expect(b.params.ITF).toBeCloseTo(scaled(37), 14);
    b.setTemperature(10);
    expect(b.params.ITF).toBe(1e-3);
    expect(a.params.ITF).toBeCloseTo(scaled(85), 14);
    expect(model.ITF).toBe(1e-3);
  });

  it('preserves defaults and zero coefficients, and native zero and negative ITF', () => {
    const cases: Record<string, number>[] = [{}, { TITF1: 0, TITF2: 0 }];
    for (const coefficients of cases) {
      const device = new BJT('q', [0, 1, 2], { ITF: 1e-3, ...coefficients });
      device.setTemperature(85);
      expect(device.params.ITF).toBe(1e-3);
    }
    const zero = new BJT('zero', [0, 1, 2], { ITF: 1, TITF1: -1 });
    zero.setTemperature(28);
    expect(zero.params.ITF).toBe(0);
    zero.setTemperature(29);
    expect(zero.params.ITF).toBe(-1);
  });

  it('rejects a non-finite temperature-adjusted ITF', () => {
    const device = new BJT('overflow', [0, 1, 2], { ITF: 1, TITF2: 1e308 });
    expect(() => device.setTemperature(85)).toThrow(/temperature-adjusted ITF/);
  });

  it.each([0.62, 0.72])('uses adjusted ITF for charge and Jacobian at bias %s', bias => {
    const model = { IS: 1e-15, BF: 100, TF: 1e-9, XTF: 2, ITF: 1e-3 };
    const withLaw = new BJT('law', [0, 1, 2], { ...model, TITF1: 0.002, TITF2: 0.00001 });
    const fixed = new BJT('fixed', [0, 1, 2], { ...model, ITF: 1e-3 * (1 + 0.002 * 58 + 0.00001 * 58 * 58) });
    const without = new BJT('without', [0, 1, 2], model);
    const voltages = new Float64Array([1, bias, 0]);
    const ctx: StampContext = { stampG: () => {}, stampB: () => {}, stampC: () => {}, getVoltage: n => n < 0 ? 0 : voltages[n], getCurrent: () => 0, time: 0, dt: 1e-9, numNodes: 3, sourceScale: 1, useDcSourceValue: false };
    for (const device of [withLaw, fixed, without]) {
      device.setTemperature(85);
      device.stampTransientCharge(ctx, { method: 'euler', dt: 1e-9 });
    }
    for (const field of ['qBE', 'capBE'] as const) {
      expect(withLaw['chargePoint'][field]).toBeCloseTo(fixed['chargePoint'][field], 22);
      expect(withLaw['chargePoint'][field]).not.toBe(without['chargePoint'][field]);
    }
  });

  it('does not alter DC currents when only ITF coefficients change', async () => {
    const entry = oracle.find(({ deck }) => deck.startsWith('BJT ITF NPN 85 0.72 both'))!;
    const dc = (deck: string) => simulate(deck.replace('.ac dec 1 1k 1Meg', '.op'));
    const withCoefficients = (await dc(entry.deck)).dc!;
    const withoutCoefficients = (await dc(entry.deck.replace('TITF1=0.002 TITF2=0.00001', ''))).dc!;
    for (const source of ['vc', 'vb', 've']) expect(withCoefficients.current(source)).toBe(withoutCoefficients.current(source));
  });

  it.each(['TEMP=85 DTEMP=12', 'DTEMP=58'])('honors instance %s in public AC', async instance => {
    const entry = oracle.find(({ deck }) => deck.startsWith('BJT ITF NPN 85 0.72 both'))!;
    const adjusted = entry.deck.replace('.options temp=85', '.options temp=27').replace('q1 c b e qm', `q1 c b e qm ${instance}`);
    const result = (await simulate(adjusted)).ac!;
    for (const [i, reference] of entry.currents.vb.entries()) {
      const point = result.current('vb')[i];
      const angle = point.phase * Math.PI / 180;
      for (const [part, actual] of [point.magnitude * Math.cos(angle), point.magnitude * Math.sin(angle)].entries()) {
        expect(Math.abs(actual - reference[part])).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference[part]));
      }
    }
  });

  it.each(oracle)('matches ngspice complex currents for $deck', async ({ deck, frequencies, currents }) => {
    const ac = (await simulate(deck)).ac!;
    expect(ac.frequencies).toHaveLength(frequencies.length);
    for (const [i, frequency] of frequencies.entries()) {
      expect(ac.frequencies[i]).toBeCloseTo(frequency, 5);
      for (const source of ['vc', 'vb', 've']) {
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
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    const absolute = errors.map(e => e.absolute), relative = errors.map(e => e.relative);
    console.info('ITF temperature parity', { count: errors.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative) });
  });
});
