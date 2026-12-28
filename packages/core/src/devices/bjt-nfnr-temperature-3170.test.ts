import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { BJT } from './bjt.js';

// Self-authored MIT decks. For each deck, replace .end with a .control block
// containing `set numdgt=16`, the same op/dc command, and
// `wrdata <file> i(vc) i(vb) i(ve)`, then quit, .endc and .end. ngspice-47.
// Source: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c
// Licence: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
const oracle = JSON.parse(readFileSync(new URL('./fixtures/bjt-nfnr-temperature-3170.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];

describe('BJT forward and reverse emission temperature coefficients #3170', () => {
  it('matches ngspice-47 terminal currents for each identical deck', async () => {
    const relative: number[] = [];
    const absolute: number[] = [];
    const losses: string[] = [];
    for (const { name, deck, values } of oracle) {
      let result;
      try {
        result = await simulate(deck);
      } catch (error) {
        losses.push(`${name}: ${String(error)}`);
        continue;
      }
      for (const [source, expected] of Object.entries(values)) {
        const actual = result.dcSweep ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)];
        expect(actual).toHaveLength(expected.length);
        expected.forEach((reference, i) => {
          const error = Math.abs(actual[i] - reference);
          const rel = error / Math.max(Math.abs(reference), 1e-30);
          relative.push(rel);
          absolute.push(error);
          if (!Number.isFinite(error) || error > Math.max(1e-12, 1e-6 * Math.abs(reference))) {
            losses.push(`${name} ${source}[${i}]: actual=${actual[i]} reference=${reference} abs=${error} rel=${rel}`);
          }
        });
      }
    }
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    console.info('BJT #3170 ngspice comparison', { points: absolute.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative), losses });
    expect(losses).toEqual([]);
  });

  it('uses independent quadratic laws and restores nominal values', () => {
    const model = { NF: 1.2, NR: 1.4, TNF1: 0.002, TNF2: 0.00003, TNR1: -0.001, TNR2: 0.00002 };
    const device = new BJT('Q1', [0, 1, -1], model);
    const other = new BJT('Q2', [0, 1, -1], model);
    device.setTemperature(85);
    expect(device.params.NF).toBeCloseTo(1.2 * (1 + 0.002 * 58 + 0.00003 * 58 ** 2), 14);
    expect(device.params.NR).toBeCloseTo(1.4 * (1 - 0.001 * 58 + 0.00002 * 58 ** 2), 14);
    expect(other.params.NF).toBe(1.2);
    expect(other.params.NR).toBe(1.4);
    const warm = { ...device.params };
    device.setTemperature(-15);
    device.setTemperature(85);
    expect(device.params).toEqual(warm);
    device.setTemperature(27);
    expect(device.params.NF).toBe(1.2);
    expect(device.params.NR).toBe(1.4);
  });

  it.each(['forward', 'reverse'])('changes %s current and preserves multiplier scaling', async bias => {
    const deck = oracle.find(entry => entry.name === `NPN-85-${bias}-1-op`)!.deck;
    const without = deck.replace(/TN[FR]1=[\d.]+ TN[FR]2=[\d.]+/, '');
    const source = bias === 'forward' ? 've' : 'vc';
    const current = async (input: string) => (await simulate(input)).dc!.current(source);
    const scaledChange = await current(deck) - await current(without);
    const unitChange = await current(deck.replace('2 M=3', '2 M=1')) - await current(without.replace('2 M=3', '2 M=1'));
    expect(Math.abs(scaledChange)).toBeGreaterThan(1e-10);
    expect(Math.abs(scaledChange - 3 * unitChange)).toBeLessThan(1e-12);
  });

  it.each(['TNF1', 'TNR1'])('rejects invalid effective %s without changing state', coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { [coefficient]: -0.02 });
    const before = { ...device.params };
    expect(() => device.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(device.getTemperature()).toBe(27);
    expect(device.params).toEqual(before);
  });

  it.each(['TNF1', 'TNF2', 'TNR1', 'TNR2'])('rejects non-finite effective %s', coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { [coefficient]: Number.MAX_VALUE });
    expect(() => device.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each(['TNF1', 'TNF2', 'TNR1', 'TNR2'])('applies %s independently', coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { [coefficient]: 0.00001 });
    device.setTemperature(85);
    expect(device.params.NF === 1).toBe(coefficient.startsWith('TNR'));
    expect(device.params.NR === 1).toBe(coefficient.startsWith('TNF'));
  });

  it.each(['TLEV', 'TNS1'])('continues to reject unsupported %s away from TNOM', coefficient => {
    const device = new BJT('Q1', [0, 1, -1], { [coefficient]: 1 });
    expect(() => device.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_TEMPERATURE' }));
  });
});
