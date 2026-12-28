import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { parse } from './parser/index.js';
import { MES } from './devices/mes.js';
import { resolveMESInstance, resolveMESModel } from './devices/mes-model.js';
import type { StampContext } from './devices/device.js';
const references: Record<string, { dc: number[]; ac: number[][] }> = JSON.parse(readFileSync(new URL('./mes-multiplicity-2757-ref.json', import.meta.url), 'utf8'));
const transients: Record<string, number[][]> = JSON.parse(readFileSync(new URL('./mes-multiplicity-2757-tran-ref.json', import.meta.url), 'utf8'));

// Self-authored MIT deck, ngspice-47: op + ac dec 1 1k 1g, wrdata numdgt=16.
const deck = (instance: string, type = 'NMF', extra = '') => `MES multiplicity
Vd d 0 1 ac 1
Vg g 0 -0.5 ac 0.3
Z1 d g 0 mod ${instance}
${extra}
.model mod ${type} (level=1 vto=-2 beta=2.5m rd=10 rs=10 cgs=1p cgd=0.3p)
.op
.ac dec 1 1k 1g
.end`;

function check(actual: number, expected: number): number {
  const error = Math.abs(actual - expected) / Math.max(Math.abs(expected), 1e-12);
  expect(error).toBeLessThanOrEqual(1e-5);
  return error;
}

describe('MES multiplicity #2757', () => {
  for (const [key, reference] of Object.entries(references)) {
    it(`matches ngspice-47 DC and AC: area-m ${key}`, async () => {
      const [area, m] = key.split('-');
      const result = await simulate(deck(`area=${area} m=${m}`));
      const errors = [check(result.dc!.current('vd'), reference.dc[0]), check(result.dc!.current('vg'), reference.dc[1])];
      const vectors = [result.ac!.current('vd'), result.ac!.current('vg')];
      expect(vectors[0]).toHaveLength(reference.ac.length);
      reference.ac.forEach((row, i) => {
        vectors.forEach((vector, j) => {
          const point = vector[i];
          const real = point.magnitude * Math.cos(point.phase * Math.PI / 180);
          const imag = point.magnitude * Math.sin(point.phase * Math.PI / 180);
          const re = row[j * 3 + 1], im = row[j * 3 + 2];
          const error = Math.hypot(real - re, imag - im) / Math.max(Math.hypot(re, im), 1e-12);
          expect(error).toBeLessThanOrEqual(1e-5);
          errors.push(error);
        });
      });
      console.info(`${key}: n=${errors.length} max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((a, x) => a + x*x, 0) / errors.length)}`);
    });
  }
  for (const [key, rows] of Object.entries(transients)) {
    it(`matches non-UIC transient, area-m ${key}`, async () => {
      const [area, m] = key.split('-');
      const input = deck(`area=${area} m=${m}`).replace('Vd d 0 1 ac 1', 'Vd d 0 1')
        .replace('Vg g 0 -0.5 ac 0.3', 'Vg g 0 pwl(0 -0.5 10n -0.4 20n -0.5)')
        .replace('.op\n.ac dec 1 1k 1g', '.tran 1n 20n 0 0.01n');
      const result = (await simulate(input)).transient!;
      const times = Array.from(result.time);
      const vectors = [result.voltage('d'), result.voltage('g'), result.current('vd'), result.current('vg')];
      const errors: number[] = [];
      const voltageErrors: number[] = [];
      for (const row of rows) {
        const t = row[0];
        let i = times.findIndex(x => x >= t - 1e-22);
        if (i < 0) i = times.length - 1;
        const lo = Math.max(0, i - 1);
        const f = i === lo ? 0 : (t - times[lo]) / (times[i] - times[lo]);
        vectors.forEach((v, j) => {
          const value = v[lo] + f * (v[i] - v[lo]);
          const error = Math.abs(value - row[j * 2 + 1]);
          if (j < 2) {
            expect(error).toBeLessThanOrEqual(1e-8);
            voltageErrors.push(error);
          }
          else {
            const relative = error / Math.max(Math.abs(row[j * 2 + 1]), 1e-12);
            errors.push(relative);
          }
        });
      }
      console.info(`tran voltage ${key}: n=${voltageErrors.length} max=${Math.max(...voltageErrors)} rms=${Math.sqrt(voltageErrors.reduce((a, x) => a + x*x, 0) / voltageErrors.length)}`);
      console.info(`tran ${key}: n=${errors.length} max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((a, x) => a + x*x, 0) / errors.length)}`);
      expect(Math.max(...errors)).toBeLessThanOrEqual(1e-5);
    });
  }
  it('matches omitted M and two parallel devices, including NHFET', async () => {
    const omitted = await simulate(deck('area=1'));
    const one = await simulate(deck('area=1 m=1', 'NHFET'));
    const two = await simulate(deck('area=1 m=2'));
    const parallel = await simulate(deck('area=1 m=1', 'NMF', 'Z2 d g 0 mod area=1 m=1'));
    for (const source of ['vd', 'vg']) {
      check(omitted.dc!.current(source), one.dc!.current(source));
      check(two.dc!.current(source), parallel.dc!.current(source));
      for (let i = 0; i < two.ac!.current(source).length; i++) {
        check(two.ac!.current(source)[i].magnitude, parallel.ac!.current(source)[i].magnitude);
        check(omitted.ac!.current(source)[i].magnitude, one.ac!.current(source)[i].magnitude);
      }
    }
  });
  it('preserves independent instance parameters through netlist serialization', async () => {
    const original = deck('area=2 m=2');
    const serialized = parse(original).toNetlist();
    expect(serialized).toMatch(/Z1\s+d\s+g\s+0\s+mod\s+.*AREA=2.*M=2/i);
    const [before, after] = await Promise.all([simulate(original), simulate(serialized)]);
    check(after.dc!.current('vd'), before.dc!.current('vd'));
  });
  it('resets non-UIC charge history to the same state as a fresh device', () => {
    const model = resolveMESModel({ name: 'mod', type: 'NMF', params: { CGS: 1e-12, CGD: 0.3e-12 } });
    const instance = resolveMESInstance({ AREA: 2, M: 0.5 });
    const device = new MES('Z1', [0, 1, 2], model, instance);
    const fresh = new MES('Z2', [0, 1, 2], model, instance);
    const values = [1, -0.5, 0];
    let stamps: number[] = [];
    const ctx: StampContext = { stampG: (_r, _c, v) => { stamps.push(v); }, stampB: (_r, v) => { stamps.push(v); },
      stampC: () => {}, getVoltage: n => values[n], getCurrent: () => 0, time: 0, dt: 1e-9, numNodes: 3,
      sourceScale: 1, useDcSourceValue: false };
    const integrate = (target: MES) => { target.stamp(ctx); target.stampTransientCharge(ctx, { method: 'trapezoidal', dt: 1e-9 }); };
    device.acceptTransientStep(ctx);
    values[1] = -0.4;
    integrate(device);
    device.acceptTransientStep(ctx);
    device.resetTransient();
    values[1] = -0.5;
    device.acceptTransientStep(ctx);
    fresh.acceptTransientStep(ctx);
    values[1] = -0.45;
    stamps = []; integrate(device); const resetStamps = stamps;
    stamps = []; integrate(fresh);
    expect(stamps).toEqual(resetStamps);
    const tolerance = { reltol: 1e-3, abstol: 1e-12, vntol: 1e-6 };
    expect(device.convergenceTest(Float64Array.from(values), tolerance)).toBe(true);
    expect(device.convergenceTest(Float64Array.from([1, -0.44, 0]), tolerance)).toBe(false);
  });
  it.each(['m=0', 'm=-1', 'm=1e999', 'm=NaN', 'm=1 m=2'])('rejects invalid %s with line context', async instance => {
    await expect(simulate(deck(instance))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 4, context: `Z1 d g 0 mod ${instance}` });
  });
  it.each(['NMF level=2', 'NMF level=3', 'NHFET level=5'])('does not allow M for %s', async model => {
    const input = deck('m=2').replace('NMF (level=1 vto=-2 beta=2.5m rd=10 rs=10 cgs=1p cgd=0.3p)', model);
    await expect(simulate(input)).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 4, context: 'Z1 d g 0 mod m=2', message: expect.stringMatching(/instance parameter.*M/) });
  });
});
