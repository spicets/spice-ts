import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { resolveNJFETParams } from './jfet.js';
type Oracle = {
  rows: { polarity: number; vd: number; vg: number; name: string; value: number; scale: string; gate: number[]; drain: number[] }[];
  transient: { polarity: number; name: string; value: number; points: number[][] }[];
};
const oracle = JSON.parse(readFileSync(new URL('./jfet2-charge-parameters-oracle.json', import.meta.url), 'utf8')) as Oracle;

// Self-authored MIT deck, ngspice-47; qgg/PScharge: ngspice/ngspice,
// tag ngspice-47, src/spicelib/devices/jfet2/psmodel.c (BSD-3-Clause).
describe('JFET2 nondefault gate charge parameters', () => {
  it('keeps unsupported channel parameters and LEVEL=1 charge parameters rejected', () => {
    for (const name of ['XI', 'XC', 'ACGAM']) {
      expect(() => resolveNJFETParams({ LEVEL: 1, [name]: 1 })).toThrow(UnsupportedModelParameterError);
    }
    for (const name of ['MXI', 'Z', 'LFGAM']) {
      expect(() => resolveNJFETParams({ LEVEL: 2, [name]: 1 })).toThrow(UnsupportedModelParameterError);
    }
  });
  it('rejects singular or unsupported XI and nonfinite charge parameters', () => {
    // ngspice-47 produces no OP for XI=0 and NaN currents for XI=-1.
    // Negative XI can be finite, but is deliberately outside this bounded subset.
    for (const value of [0, -1, -5, Infinity, NaN]) {
      expect(() => resolveNJFETParams({ LEVEL: 2, XI: value })).toThrow(InvalidCircuitError);
    }
    for (const name of ['XC', 'ACGAM']) for (const value of [Infinity, NaN]) {
      expect(() => resolveNJFETParams({ LEVEL: 2, [name]: value })).toThrow(InvalidCircuitError);
    }
  });
  it('resolves default LEVEL=2 geometry without affecting LEVEL=1', () => {
    expect(resolveNJFETParams({ LEVEL: 2 })).toMatchObject({ XI: 1000, XC: 0, ACGAM: 0 });
    expect(resolveNJFETParams({ LEVEL: 1 })).toMatchObject({ XI: 1000, XC: 0, ACGAM: 0 });
  });
  it('matches ngspice UIC transient voltages at 25 matched times', async () => {
    let maxRelative = 0;
    for (const row of oracle.transient) {
      const { polarity: p, name, value } = row;
      const result = await simulate(`JFET2 UIC oracle
V1 v 0 ${p * 5}
R1 v d 1k
VB b 0 ${p * -1}
RG g b 10k
J1 d g 0 JM off ic=${p * 2},${p * -1}
.model JM ${p === 1 ? 'NJF' : 'PJF'} LEVEL=2 CGS=1n CGD=0.5n ${name}=${value}
.tran 0.1u 10u uic
.end`);
      const tran = result.transient!;
      for (const [t, drain, gate] of row.points) {
        const i = Array.from(tran.time).findIndex(time => time >= t!);
        expect(i).toBeGreaterThan(0);
        const fraction = (t! - tran.time[i - 1]!) / (tran.time[i]! - tran.time[i - 1]!);
        for (const [node, expected] of [['d', drain], ['g', gate]] as const) {
          const v = tran.voltage(node);
          const actual = v[i - 1]! + fraction * (v[i]! - v[i - 1]!);
          const relative = Math.abs(actual - expected!) / Math.abs(expected!);
          maxRelative = Math.max(maxRelative, relative);
          expect(relative, JSON.stringify({ p, name, value, t, node, expected, actual })).toBeLessThanOrEqual(0.01);
        }
      }
    }
    console.info(`JFET2 UIC oracle: ${oracle.transient.length * 25 * 2} matched voltages, maximum relative error ${maxRelative}`);
  });
  it('matches ngspice AC at three biases for each nondefault parameter and polarity', async () => {
    let maxRelative = 0;
    for (const row of oracle.rows) {
      const { polarity: p, vd, vg, name, value, scale } = row;
      const result = await simulate(`JFET2 oracle
Vd d 0 ${p * vd}
Vg g 0 DC ${p * vg} AC 1
J1 d g 0 JM ${scale}
.model JM ${p === 1 ? 'NJF' : 'PJF'} LEVEL=2 CGS=1n CGD=0.5n ${name}=${value}
.ac lin 1 1k 1k
.end`);
      for (const [source, expected] of [['Vg', row.gate], ['Vd', row.drain]] as const) {
        const v = result.ac!.current(source)[0]!;
        const real = v.magnitude * Math.cos(v.phase * Math.PI / 180);
        const imag = v.magnitude * Math.sin(v.phase * Math.PI / 180);
        const error = Math.hypot(real - expected[0]!, imag - expected[1]!);
        const magnitude = Math.hypot(expected[0]!, expected[1]!);
        maxRelative = Math.max(maxRelative, error / magnitude);
        const context = JSON.stringify({ row, source, real, imag });
        expect(error, context).toBeLessThanOrEqual(magnitude > 1e-12 ? 1e-5 * magnitude : 1e-12);
        for (const [actual, reference] of [[real, expected[0]!], [imag, expected[1]!]] as const) {
          expect(Math.abs(actual - reference), context).toBeLessThanOrEqual(Math.max(1e-5 * Math.abs(reference), 1e-12));
        }
      }
    }
    console.info(`JFET2 AC oracle: ${oracle.rows.length * 2} currents, maximum relative error ${maxRelative}`);
  });
  it('matches ngspice complex gate current with XI, XC and ACGAM', async () => {
    const result = await simulate(`JFET nondefault charge
Vd d 0 2
Vg g 0 DC -1 AC 1
J1 d g 0 JM
.model JM NJF LEVEL=2 CGS=1n CGD=0.5n XI=5 XC=0.2 ACGAM=0.1
.ac lin 1 1k 1k
.end`);
    const v = result.ac!.current('Vg')[0]!;
    const real = v.magnitude * Math.cos(v.phase * Math.PI / 180);
    const imag = v.magnitude * Math.sin(v.phase * Math.PI / 180);
    expect(Math.hypot(real - -2e-12, imag - -8.05898755318630e-6)).toBeLessThan(8.05898755318630e-11);
  });
});
