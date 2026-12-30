import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { BJT } from './bjt.js';

// Self-authored MIT decks, ngspice-47, identical inputs and two identical runs.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
const oracle = JSON.parse(readFileSync(new URL('./fixtures/bjt-tlev1-3222.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: number[][];
}[];

it('accepts a TLEV=1 BJT away from nominal temperature', async () => {
  const deck = `TLEV1
VC c 0 1
VB b 0 0.6
VE e 0 0
Q1 c b e mod
.model mod NPN (TLEV=1 XTB=0.001)
.temp 85
.op
.end`;
  const result = await simulate(deck);
  expect(Number.isFinite(result.dc!.current('vc'))).toBe(true);
});

it('matches ngspice terminal currents and KCL for TLEV1 OP and DC', async () => {
  const errors: number[] = [];
  const relative: number[] = [];
  const losses: string[] = [];
  let maxKcl = 0;
  for (const { name, deck, values } of oracle) {
    try {
      const result = await simulate(deck);
      const actual = ['vc', 'vb', 've', 'vs'].map(source => result.dcSweep
        ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)]);
      for (let terminal = 0; terminal < 4; terminal++) {
        if (actual[terminal].length !== values[terminal].length) {
          losses.push(`${name} terminal ${terminal}: sample count ${actual[terminal].length} != ${values[terminal].length}`);
          continue;
        }
        values[terminal].forEach((reference, i) => {
          const error = Math.abs(actual[terminal][i] - reference);
          errors.push(error);
          relative.push(error / Math.max(Math.abs(reference), 1e-30));
          if (!Number.isFinite(error) || error > 1e-12 + 2e-5 * Math.abs(reference)) {
            losses.push(`${name} terminal ${terminal}[${i}]: actual=${actual[terminal][i]} reference=${reference} error=${error}`);
          }
        });
      }
      for (let i = 0; i < actual[0].length; i++) {
        const kcl = Math.abs(actual.reduce((sum, terminal) => sum + terminal[i], 0));
        maxKcl = Math.max(maxKcl, kcl);
        if (!Number.isFinite(kcl) || kcl > 1e-12) losses.push(`${name}[${i}] KCL=${kcl}`);
      }
    } catch (error) {
      losses.push(`${name}: ${String(error)}`);
    }
  }
  const rms = (xs: number[]) => Math.sqrt(xs.reduce((sum, x) => sum + x * x, 0) / xs.length);
  console.info('BJT #3222 ngspice comparison', { points: errors.length, maxAbsolute: Math.max(...errors), rmsAbsolute: rms(errors), maxRelative: Math.max(...relative), rmsRelative: rms(relative), maxKcl, losses });
  expect(losses).toEqual([]);
});

it.each(['TIS1', 'TIS2', 'TISE1', 'TISE2', 'TISC1', 'TISC2', 'TISS1', 'TISS2'])('rejects unsupported nonzero %s away from TNOM', parameter => {
  const device = new BJT('Q1', [0, 1, -1], { TLEV: 1, [parameter]: 0.01 });
  expect(() => device.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_TEMPERATURE' }));
});

it('preserves nominal values, temperature isolation, and rejects invalid beta factors', () => {
  const model = { TLEV: 1, XTB: 0.002, BF: 100, ISE: 1e-13 };
  const a = new BJT('Q1', [0, 1, -1], model);
  const b = new BJT('Q2', [0, 1, -1], model);
  a.setTemperature(85);
  expect(a.params.BF).toBeCloseTo(111.6, 12);
  expect(b.params.BF).toBe(100);
  a.setTemperature(27);
  expect(a.params.BF).toBe(100);
  expect(a.params.ISE).toBe(1e-13);
  const invalid = new BJT('Q3', [0, 1, -1], { TLEV: 1, XTB: -0.02 });
  expect(() => invalid.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  expect(invalid.getTemperature()).toBe(27);
});

it('distinguishes omitted and explicit zero coefficients without changing TLEV0', () => {
  const common = { XTB: 0.002, BF: 100, BR: 2, ISE: 1e-13, ISC: 2e-13 };
  const legacy = new BJT('Q0', [0, 1, -1], common);
  const explicitLegacy = new BJT('Q00', [0, 1, -1], { ...common, TLEV: 0 });
  const linear = new BJT('Q1', [0, 1, -1], { ...common, TLEV: 1 });
  const explicitZero = new BJT('Q2', [0, 1, -1], { ...common, TLEV: 1, TBF1: 0, TBR1: 0, TIS1: 0 });
  for (const device of [legacy, explicitLegacy, linear, explicitZero]) device.setTemperature(85);
  expect(explicitLegacy.params).toEqual(legacy.params);
  expect(linear.params.BF).toBeCloseTo(111.6, 12);
  expect(explicitZero.params.BF).toBe(100);
  expect(explicitZero.params.BR).toBe(2);
  expect(explicitZero.params.ISE).toBe(linear.params.ISE);
  expect(explicitZero.params.ISC).toBe(linear.params.ISC);
});

it('isolates instance temperature and rejects nonfinite effective temperature', () => {
  const model = { TLEV: 1, XTB: 0.002, BF: 100 };
  const fixed = new BJT('Q1', [0, 1, -1], model, { TEMP: 85 });
  const ambient = new BJT('Q2', [0, 1, -1], model);
  fixed.setTemperature(-15);
  ambient.setTemperature(-15);
  expect(fixed.params.BF).toBeCloseTo(111.6, 12);
  expect(ambient.params.BF).toBeCloseTo(91.6, 12);
  expect(() => ambient.setTemperature(Number.NaN)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  expect(ambient.getTemperature()).toBe(-15);
});
