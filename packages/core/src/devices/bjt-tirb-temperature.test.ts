import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

// Self-authored MIT decks, ngspice-47. A control block only runs the stated
// analysis and prints i(vc), i(vb), i(ve) with numdgt=16.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
const oracle = JSON.parse(readFileSync(new URL('./bjt-tirb-temperature.oracle.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];
const errors: { absolute: number; relative: number }[] = [];

describe('BJT IRB temperature coefficients', () => {
  it('scales the nominal IRB without compounding across temperatures', () => {
    const device = new BJT('Q1', [0, 1, 2, -1, 3], { RB: 100, RBM: 10, IRB: 0.001, TIRB1: 0.002, TIRB2: 0.00001 }, { AREA: 2, M: 3 });
    for (const temperature of [85, -15, 85, 27]) {
      device.setTemperature(temperature);
      const dt = temperature - 27;
      expect(device.params.IRB).toBeCloseTo(0.006 * (1 + 0.002 * dt + 0.00001 * dt * dt), 14);
    }
  });

  it.each(oracle)('matches ngspice-47 terminal currents: $name', async ({ deck, values }) => {
    const result = await simulate(deck);
    for (const [source, expected] of Object.entries(values)) {
      const actual = result.dcSweep ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)];
      expect(actual).toHaveLength(expected.length);
      for (const [i, reference] of expected.entries()) {
        const absolute = Math.abs(actual[i] - reference);
        errors.push({ absolute, relative: absolute / Math.max(Math.abs(reference), 1e-30) });
        expect(absolute).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference));
      }
    }
  });

  afterAll(() => {
    if (!errors.length) return;
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    const absolute = errors.map(e => e.absolute);
    const relative = errors.map(e => e.relative);
    console.info('TIRB parity', { count: errors.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative) });
  });

  it('rejects invalid effective IRB without changing the prior state', () => {
    const coefficients: Record<string, number>[] = [{ TIRB1: -0.02 }, { TIRB2: -1 }, { TIRB1: 1e308 }];
    for (const coeff of coefficients) {
      const device = new BJT('Q1', [0, 1, 2, -1, 3], { RB: 100, RBM: 10, IRB: 0.001, ...coeff });
      const before = { ...device.params };
      expect(() => device.setTemperature(100)).toThrow(InvalidCircuitError);
      expect(device.getTemperature()).toBe(27);
      expect(device.params).toEqual(before);
    }
  });

  it('preserves zero IRB when temperature coefficients would be invalid', () => {
    const device = new BJT('Q1', [0, 1, 2, -1, 3], { RB: 100, RBM: 10, IRB: 0, TIRB1: -1 });
    device.setTemperature(100);
    expect(device.params.IRB).toBe(0);
  });

  it.each(['TEMP=85', 'DTEMP=58'])('honors instance %s with nominal circuit temperature', async instance => {
    const record = oracle.find(x => x.name === 'NPN-85-both-op')!;
    const deck = record.deck.replace('temp=85', 'temp=27').replace('M=3', `M=3 ${instance}`);
    const result = await simulate(deck);
    for (const [source, values] of Object.entries(record.values)) {
      expect(Math.abs(result.dc!.current(source) - values[0])).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(values[0]));
    }
  });

  it('changes the finite-difference base conductance in the reference direction', async () => {
    const withLaw = oracle.find(x => x.name === 'NPN-85-both-dc')!;
    const without = oracle.find(x => x.name === 'NPN-85-zero-dc')!;
    const actualA = Array.from((await simulate(withLaw.deck)).dcSweep!.current('vb'));
    const actualB = Array.from((await simulate(without.deck)).dcSweep!.current('vb'));
    const slope = (values: number[]) => (values[4] - values[3]) / 0.04;
    const expectedChange = slope(withLaw.values.vb) - slope(without.values.vb);
    expect(Math.abs(expectedChange)).toBeGreaterThan(0.001);
    expect(Math.abs((slope(actualA) - slope(actualB)) - expectedChange)).toBeLessThan(1e-8);
  });
});
