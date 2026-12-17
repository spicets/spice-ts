import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';
import { JFET } from './jfet.js';

type Oracle = {
  rows: { xi: number; polarity: number; vd: number; vg: number; scale: string; gate: number[]; drain: number[] }[];
  transient: { xi: number; polarity: number; supply: number; gate: number; initial: number; scale: string; points: number[][] }[];
};
// Self-authored MIT decks. ngspice-47, BSD-3-Clause: https://github.com/ngspice/ngspice/tree/ngspice-47
const oracle = JSON.parse(readFileSync(new URL('./jfet2-negative-xi-oracle.json', import.meta.url), 'utf8')) as Oracle;

it('rejects a bias-dependent singular channel without leaking nonfinite values', () => {
  const jfet = new JFET('J1', [0, 1, -1], { LEVEL: 2, XI: -2, VTO: -2, PB: 1 });
  expect(() => jfet.noiseOperatingPoint(new Float64Array([2, 4]), 1e-12)).toThrow(InvalidCircuitError);
});

it('rejects singular charge at zero drain bias', async () => {
  await expect(simulate(`JFET2 singular negative XI charge
Vd d 0 0
Vg g 0 DC -1 AC 1
J1 d g 0 JM
.model JM NJF LEVEL=2 CGS=1n PB=1 VTO=1 XI=-2
.ac lin 1 1k 1k
.end`)).rejects.toBeInstanceOf(InvalidCircuitError);
});

it('matches ngspice-47 AC for negative XI, both polarities and drain directions', async () => {
  let maxRelative = 0;
  for (const { xi, polarity: p, vd, vg, scale, gate, drain } of oracle.rows) {
    const result = await simulate(`JFET2 negative XI AC oracle
Vd d 0 ${p * vd}
Vg g 0 DC ${p * vg} AC 1
J1 d g 0 JM ${scale}
.model JM ${p === 1 ? 'NJF' : 'PJF'} LEVEL=2 CGS=1n CGD=0.5n XI=${xi}
.ac lin 1 1k 1k
.end`);
    for (const [source, expected] of [['Vg', gate], ['Vd', drain]] as const) {
      const value = result.ac!.current(source)[0]!;
      const real = value.magnitude * Math.cos(value.phase * Math.PI / 180);
      const imag = value.magnitude * Math.sin(value.phase * Math.PI / 180);
      const error = Math.hypot(real - expected[0]!, imag - expected[1]!);
      const magnitude = Math.hypot(expected[0]!, expected[1]!);
      maxRelative = Math.max(maxRelative, error / magnitude);
      expect(error, JSON.stringify({ xi, p, vd, vg, scale, source, expected, real, imag })).toBeLessThanOrEqual(magnitude > 1e-12 ? 1e-5 * magnitude : 1e-12);
    }
  }
  console.info(`negative XI AC: ${oracle.rows.length * 2} currents, max relative ${maxRelative}`);
});

it('matches ngspice-47 UIC transients at 24 matched points', async () => {
  let maxRelative = 0;
  for (const { xi, polarity: p, supply, gate, initial, scale, points } of oracle.transient) {
    const result = await simulate(`JFET2 negative XI UIC oracle
V1 v 0 ${p * supply}
R1 v d 1k
VB b 0 ${p * gate}
RG g b 10k
J1 d g 0 JM ${scale} off ic=${p * initial},${p * gate}
.model JM ${p === 1 ? 'NJF' : 'PJF'} LEVEL=2 CGS=1n CGD=0.5n XI=${xi}
.tran 0.1u 10u uic
.end`);
    const tran = result.transient!;
    for (const [t, drain, gate] of points) {
      const i = Array.from(tran.time).findIndex(time => time >= t!);
      expect(i).toBeGreaterThan(0);
      const fraction = (t! - tran.time[i - 1]!) / (tran.time[i]! - tran.time[i - 1]!);
      for (const [node, expected] of [['d', drain], ['g', gate]] as const) {
        const v = tran.voltage(node);
        const actual = v[i - 1]! + fraction * (v[i]! - v[i - 1]!);
        const relative = Math.abs(actual - expected!) / Math.abs(expected!);
        maxRelative = Math.max(maxRelative, relative);
        expect(relative, JSON.stringify({ xi, p, supply, gate, initial, scale, t, node, expected, actual })).toBeLessThanOrEqual(0.01);
      }
    }
  }
  console.info(`negative XI UIC: ${oracle.transient.length * 24 * 2} voltages, max relative ${maxRelative}`);
});
