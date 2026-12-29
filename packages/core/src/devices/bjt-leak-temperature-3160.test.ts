import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { BJT } from './bjt.js';

// Self-authored MIT decks. ngspice-47, two identical runs per deck. Run the
// stored deck with a .control block containing `set numdgt=16`, the same .op
// or .dc analysis and `print i(vc) i(vb) i(ve)`. The control block only prints.
// ngspice source and licence: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c
const oracle = JSON.parse(readFileSync(new URL('./fixtures/bjt-leak-temperature-3160.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];

describe('BJT leakage emission temperature coefficients #3160', () => {
  it.each(oracle)('matches ngspice-47 terminal currents: $name', async ({ deck, values }) => {
    const result = await simulate(deck);
    for (const [source, expected] of Object.entries(values)) {
      const actual = result.dcSweep ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)];
      expect(actual).toHaveLength(expected.length);
      for (const [i, reference] of expected.entries()) {
        expect(Number.isFinite(actual[i])).toBe(true);
        expect(Math.abs(actual[i] - reference)).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(reference)));
      }
    }
    const currents = ['vc', 'vb', 've'].map(source => result.dcSweep
      ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)]);
    for (let i = 0; i < currents[0].length; i++) {
      // The simulator includes numerical shunt currents in source currents.
      const residual = currents[0][i] + currents[1][i] + currents[2][i];
      const nativeResidual = values.vc[i] + values.vb[i] + values.ve[i];
      expect(Math.abs(nativeResidual)).toBeLessThan(2e-11);
      expect(Math.abs(residual - nativeResidual)).toBeLessThan(3e-12);
    }
  });

  it.each(oracle.filter(entry => entry.name.endsWith('-op')))('changes $name relative to zero coefficient', async ({ deck, values }) => {
    const baseline = (await simulate(deck.replace(/T(?:NE|NC)[12]=[.\d]+/, ''))).dc!;
    const actual = (await simulate(deck)).dc!;
    const signal = deck.includes('TNC') ? 'vc' : 'vb';
    expect(Math.abs(actual.current(signal) - baseline.current(signal))).toBeGreaterThan(1e-12);
    expect(Math.abs(values[signal][0] - baseline.current(signal))).toBeGreaterThan(1e-12);
  });

  it('preserves TNOM and zero-coefficient controls and instance scaling', async () => {
    const deck = oracle[0].deck;
    const without = deck.replace(/TNE1=[.\d]+/, '');
    for (const input of [without, deck.replace('TNE1=.002', 'TNE1=0 TNE2=0 TNC1=0 TNC2=0')]) {
      const current = (await simulate(input)).dc!.current('vb');
      expect(current).toBe((await simulate(without)).dc!.current('vb'));
    }
    const nominal = deck.replace('temp=0', 'temp=27');
    expect((await simulate(nominal)).dc!.current('vb')).toBe((await simulate(nominal.replace(/TNE1=[.\d]+/, ''))).dc!.current('vb'));
    const scaled = (await simulate(deck)).dc!;
    const unit = (await simulate(deck.replace('QM 2 M=3', 'QM'))).dc!;
    const scaledZero = (await simulate(without)).dc!;
    const unitZero = (await simulate(without.replace('QM 2 M=3', 'QM'))).dc!;
    for (const source of ['vc', 'vb', 've']) {
      const scaledChange = scaled.current(source) - scaledZero.current(source);
      const unitChange = unit.current(source) - unitZero.current(source);
      expect(Math.abs(scaledChange - 6 * unitChange)).toBeLessThan(1e-12);
    }
  });

  it.each(['TNE1', 'TNC1'])('rejects invalid effective %s without mutating state', async coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { [coefficient]: -0.01 });
    const before = { ...device.params };
    expect(() => device.setTemperature(127)).toThrow(/temperature-adjusted leakage emission coefficient/);
    expect(device.getTemperature()).toBe(27);
    expect(device.params).toEqual(before);
    const deck = oracle[0].deck.replace('TNE1=.002', `${coefficient}=-.01`).replace('temp=0', 'temp=127');
    await expect(simulate(deck)).rejects.toThrow(/temperature-adjusted leakage emission coefficient/);
  });

  it('recomputes from nominal emissions when changing temperature repeatedly', () => {
    const device = new BJT('Q1', [0, 1, -1], { NE: 1.5, NC: 2, TNE1: 0.002, TNC2: 0.00003 });
    const nominal = { ...device.params };
    device.setTemperature(75);
    const warm = { ...device.params };
    device.setTemperature(0);
    device.setTemperature(75);
    expect(device.params).toEqual(warm);
    device.setTemperature(27);
    expect(device.params).toEqual(nominal);
  });
});
