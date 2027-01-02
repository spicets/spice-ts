import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { MNAAssembler } from '../mna/assembler.js';
import { JFET } from './jfet.js';

// Authored MIT deck; ngspice-47 a80f6e3e95d51534905b1f23410a951802666656, BSD-3-Clause.
const rows = JSON.parse(readFileSync(new URL('./jfet2-cds-transient-oracle.json', import.meta.url), 'utf8')) as Record<string, number[][]>;

it('matches every native NJF and PJF transient sample', async () => {
  const losses: object[] = [];
  for (const p of [1, -1] as const) {
    const deck = `JFET2 CDS transient authored MIT
Vdd supply 0 ${5 * p}
Rload supply d 10
Vg g 0 PULSE(${-p} ${-0.8 * p} 20n 100n 100n 200n 600n)
Vs s 0 0
J1 d g s jm AREA=1 M=1
.model jm ${p === 1 ? 'NJF' : 'PJF'} LEVEL=2 CDS=1p RD=10 RS=20
.tran 1n 400n
.end`;
    const tran = (await simulate(deck)).transient!;
    const vectors = [tran.voltage('d'), tran.voltage('s'), tran.current('Vdd'), tran.current('Vg'), tran.current('Vs')];
    const samples = rows[p === 1 ? 'NJF' : 'PJF'];
    const errors: number[][] = vectors.map(() => []);
    let maxKcl = 0;
    for (const sample of samples) {
      let i = 0;
      while (i + 1 < tran.time.length && tran.time[i + 1] < sample[0]) i++;
      expect(tran.time[i]).toBeLessThanOrEqual(sample[0]);
      const next = Math.min(i + 1, tran.time.length - 1);
      expect(tran.time[next]).toBeGreaterThanOrEqual(sample[0]);
      const w = next === i ? 0 : (sample[0] - tran.time[i]) / (tran.time[next] - tran.time[i]);
      const values = vectors.map(v => v[i] + w * (v[next] - v[i]));
      maxKcl = Math.max(maxKcl, Math.abs(values[2] + values[3] + values[4]));
      values.forEach((value, j) => {
        const error = Math.abs(value - sample[j + 1]);
        const peak = Math.max(...samples.map(s => Math.abs(s[j + 1])));
        const bound = (j < 2 ? 1e-6 : 1e-10) + 1e-3 * peak;
        errors[j].push(error);
        if (!Number.isFinite(error) || error > bound) losses.push({ p, time: sample[0], vector: j, error, bound });
      });
    }
    console.info('JFET2 transient', { p, native: samples.length, actual: tran.time.length, metrics: errors.map(e => ({ max: Math.max(...e), rms: Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length) })), maxKcl, losses });
    expect(maxKcl).toBeLessThan(1e-9);
  }
  expect(losses).toEqual([]);
});

it.each([1, -1] as const)('stamps the drain-source companion for polarity %i', (polarity) => {
  const stamp = (cds: number) => {
    const j = new JFET('J1', [0, 1, 2], { LEVEL: 2, CDS: cds }, polarity, { AREA: 2, M: 3 });
    const a = new MNAAssembler(3, 0);
    const ctx = a.getStampContext();
    a.solution[0] = polarity;
    a.solution[2] = 0.4 * polarity;
    j.acceptTransientStep(ctx);
    a.solution[0] = 2 * polarity;
    const g = Array.from({ length: 3 }, () => [0, 0, 0]);
    const b = [0, 0, 0];
    j.stampTransientCharge({
      ...ctx,
      stampG: (row, column, value) => { g[row][column] += value; },
      stampB: (row, value) => { b[row] += value; },
    }, { method: 'euler', dt: 1e-9 });
    return { g, b, voltage: [...a.solution] };
  };
  const withCds = stamp(1e-12);
  const withoutCds = stamp(0);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const expected = row === 1 || col === 1 ? 0 : (row === col ? 0.006 : -0.006);
      expect(withCds.g[row][col] - withoutCds.g[row][col]).toBeCloseTo(expected, 12);
    }
    const residual = (s: typeof withCds) => s.g[row].reduce((sum, value, col) => sum + value * s.voltage[col], -s.b[row]);
    const expected = row === 0 ? 0.006 * polarity : row === 2 ? -0.006 * polarity : 0;
    expect(residual(withCds) - residual(withoutCds)).toBeCloseTo(expected, 12);
  }
});

it('preserves accepted history across rejected trials and reset, scaling AREA and M', () => {
  for (const polarity of [1, -1] as const) {
    const j = new JFET('J1', [0, 1, 2], { LEVEL: 2, CDS: 1e-12 }, polarity, { AREA: 2, M: 3 });
    const a = new MNAAssembler(3, 0);
    const ctx = a.getStampContext();
    const currents = () => {
      const b = [0, 0, 0];
      j.stampAcceptedChargeCurrent({ ...ctx, stampB: (node, value) => { b[node] += value; } });
      return b;
    };
    a.solution[0] = polarity;
    j.acceptTransientStep(ctx);
    expect(currents()).toEqual([0, 0, 0]);
    a.solution[0] = 2 * polarity;
    j.stampTransientCharge(ctx, { method: 'euler', dt: 1e-9 });
    j.acceptTransientStep(ctx);
    const accepted = currents();
    expect(accepted[0]).toBeCloseTo(-polarity * 0.006, 12);
    expect(accepted[2]).toBeCloseTo(polarity * 0.006, 12);
    a.solution[0] = 10 * polarity;
    j.stampTransientCharge(ctx, { method: 'euler', dt: 1e-9 });
    expect(currents()).toEqual(accepted);
    j.resetTransient();
    expect(currents()).toEqual([0, 0, 0]);
    j.acceptTransientStep(ctx);
    expect(currents()).toEqual([0, 0, 0]);
  }
});
