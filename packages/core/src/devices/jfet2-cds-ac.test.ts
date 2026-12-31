import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { resolveNJFETParams } from './jfet.js';

// MIT-authored deck. ngspice-47 a80f6e3e95d51534905b1f23410a951802666656,
// BSD-3-Clause, src/spicelib/devices/jfet2/{jfet2load.c,jfet2acld.c}.
// The generator runs each identical input twice and binds results to its SHA-256.
type Row = { polarity: number; area: number; mult: number; cds: string; sha256: string; samples: number[][]; probe?: number[][]; probeSha256?: string };
const template = readFileSync(new URL('./jfet2-cds-ac-oracle.cir', import.meta.url), 'utf8');
const rows = JSON.parse(readFileSync(new URL('./jfet2-cds-ac-oracle.json', import.meta.url), 'utf8')) as Row[];
function deck(row: Row): string {
  return template.replace('Vdd supply 0 5', `Vdd supply 0 ${5 * row.polarity}`)
    .replace('Vg g 0 DC -1', `Vg g 0 DC ${-row.polarity}`)
    .replace('AREA=1 M=1', `AREA=${row.area} M=${row.mult}`)
    .replace('NJF LEVEL=2 CDS=1p', `${row.polarity === 1 ? 'NJF' : 'PJF'} LEVEL=2 CDS=${row.cds}`);
}
function cartesian(v: { magnitude: number; phase: number }): [number, number] {
  const phase = v.phase * Math.PI / 180;
  return [v.magnitude * Math.cos(phase), v.magnitude * Math.sin(phase)];
}

describe('JFET2 CDS AC', () => {
  it('matches every ngspice-47 sample for NJF/PJF with RD, RS, AREA and M', async () => {
    const losses: string[] = [];
    const errors: number[][] = [[], []];
    let maxKcl = 0;
    for (const row of rows) {
      const input = deck(row);
      expect(createHash('sha256').update(input).digest('hex')).toBe(row.sha256);
      const ac = (await simulate(input)).ac!;
      expect(ac.frequencies).toHaveLength(row.samples.length);
      const vectors = [ac.voltage('d'), ac.voltage('s'), ac.voltage('g'), ac.voltage('supply'),
        ac.voltage('j1.rd'), ac.voltage('j1.rs'), ac.current('Vdd'), ac.current('Vg'), ac.current('Vs')];
      for (const vector of vectors) expect(vector).toHaveLength(row.samples.length);
      for (let i = 0; i < row.samples.length; i++) {
        const sample = row.samples[i];
        expect(ac.frequencies[i]).toBe(sample[0]);
        const actual = vectors.map(v => cartesian(v[i]));
        for (let j = 0; j < vectors.length; j++) {
          const kind = j < 6 ? 0 : 1;
          const expected = [sample[1 + j * 2], sample[2 + j * 2]];
          const error = Math.hypot(actual[j][0] - expected[0], actual[j][1] - expected[1]);
          const bound = (kind === 0 ? 1e-8 : 1e-12) + 1e-5 * Math.hypot(...expected);
          errors[kind].push(error);
          if (!Number.isFinite(error) || error > bound) losses.push(JSON.stringify({ row: [row.polarity, row.area, row.mult, row.cds], frequency: sample[0], vector: j, actual: actual[j], expected, error, bound }));
        }
        maxKcl = Math.max(maxKcl, Math.hypot(actual[6][0] + actual[7][0] + actual[8][0], actual[6][1] + actual[7][1] + actual[8][1]));
      }
    }
    const metrics = errors.map(values => ({ count: values.length, max: Math.max(...values), rms: Math.sqrt(values.reduce((sum, x) => sum + x * x, 0) / values.length) }));
    console.info('JFET2 CDS oracle', { metrics, maxKcl, losses });
    expect(maxKcl).toBeLessThan(1e-12);
    expect(losses).toEqual([]);
  });
  it('isolates the native intrinsic CDS branch by two-excitation subtraction', async () => {
    // Two CDS=0 excitations identify the intrinsic static drain-current map.
    // Subtracting that map at the CDS-on voltages leaves j*omega*CDS*AREA*M*vds.
    type C = [number, number];
    const sub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]];
    const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
    const div = (a: C, b: C): C => {
      const d = b[0] * b[0] + b[1] * b[1];
      return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
    };
    const vector = (sample: number[], index: number): C => [sample[1 + 2 * index], sample[2 + 2 * index]];
    const point = (sample: number[], scale: number): [C, C, C] => {
      const d = vector(sample, 0), g = vector(sample, 2), dp = vector(sample, 4), sp = vector(sample, 5);
      const branch = sub(d, dp);
      return [sub(dp, sp), sub(g, sp), [branch[0] * scale / 10, branch[1] * scale / 10]];
    };
    const losses: string[] = [];
    const errors: number[] = [];
    const probeErrors: number[][] = [[], []];
    let maxKcl = 0;
    for (const baseline of rows.filter(row => row.cds === '0')) {
      const input = deck(baseline).replace(`Vdd supply 0 ${5 * baseline.polarity}`, `Vdd supply 0 ${5 * baseline.polarity} AC 1`)
        .replace(`Vg g 0 DC ${-baseline.polarity} AC 1`, `Vg g 0 DC ${-baseline.polarity} AC 0`);
      expect(createHash('sha256').update(input).digest('hex')).toBe(baseline.probeSha256);
      const ac = (await simulate(input)).ac!;
      const vectors = [ac.voltage('d'), ac.voltage('s'), ac.voltage('g'), ac.voltage('supply'),
        ac.voltage('j1.rd'), ac.voltage('j1.rs'), ac.current('Vdd'), ac.current('Vg'), ac.current('Vs')];
      expect(ac.frequencies).toHaveLength(baseline.probe!.length);
      for (const vector of vectors) expect(vector).toHaveLength(baseline.probe!.length);
      for (let i = 0; i < baseline.probe!.length; i++) {
        const sample = baseline.probe![i];
        expect(ac.frequencies[i]).toBe(sample[0]);
        vectors.forEach((v, j) => {
          const actual = cartesian(v[i]), reference = vector(sample, j), kind = j < 6 ? 0 : 1;
          const error = Math.hypot(...sub(actual, reference));
          const bound = (kind === 0 ? 1e-8 : 1e-12) + 1e-5 * Math.hypot(...reference);
          probeErrors[kind].push(error);
          if (!Number.isFinite(error) || error > bound) losses.push(JSON.stringify({ probe: [baseline.polarity, baseline.area, baseline.mult], frequency: sample[0], vector: j, error, bound }));
        });
        const [id, ig, is] = vectors.slice(6).map(v => cartesian(v[i]));
        maxKcl = Math.max(maxKcl, Math.hypot(id[0] + ig[0] + is[0], id[1] + ig[1] + is[1]));
        const scale = baseline.area * baseline.mult;
        const [x0, y0, i0] = point(baseline.samples[i], scale);
        const [x1, y1, i1] = point(sample, scale);
        const determinant = sub(mul(x0, y1), mul(x1, y0));
        const a = div(sub(mul(i0, y1), mul(i1, y0)), determinant);
        const b = div(sub(mul(x0, i1), mul(x1, i0)), determinant);
        for (const row of rows.filter(r => r.polarity === baseline.polarity && r.area === baseline.area && r.mult === baseline.mult && r.cds !== '0')) {
          const [x, y, current] = point(row.samples[i], scale);
          const residual = sub(sub(current, mul(a, x)), mul(b, y));
          const capacitance = Number.parseFloat(row.cds) * 1e-12 * scale;
          const expected = mul([0, 2 * Math.PI * sample[0] * capacitance], x);
          const error = Math.hypot(...sub(residual, expected));
          const bound = 1e-12 + 1e-5 * Math.hypot(...expected);
          errors.push(error);
          if (!Number.isFinite(error) || error > bound) losses.push(JSON.stringify({ row: [row.polarity, row.area, row.mult, row.cds], frequency: sample[0], residual, expected, error, bound }));
        }
      }
    }
    const metric = (values: number[]) => ({ count: values.length, max: Math.max(...values), rms: Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length) });
    console.info('JFET2 CDS subtraction', { branch: metric(errors), probe: probeErrors.map(metric), maxKcl, losses });
    expect(maxKcl).toBeLessThan(1e-12);
    expect(losses).toEqual([]);
  });
  it('rejects invalid CDS and preserves LEVEL=1 rejection', () => {
    for (const value of [-1, Infinity, NaN]) {
      expect(() => resolveNJFETParams({ LEVEL: 2, CDS: value }, 'J1')).toThrow(InvalidCircuitError);
      expect(() => resolveNJFETParams({ LEVEL: 2, CDS: value }, 'J1')).toThrow(/level-2.*J1.*CDS/);
    }
    expect(() => resolveNJFETParams({ LEVEL: 1, CDS: 0 })).toThrow(UnsupportedModelParameterError);
  });
  it('keeps CDS inert in operating point and zero CDS transparent in transient', async () => {
    const base = deck(rows.find(row => row.polarity === 1 && row.area === 1 && row.mult === 1 && row.cds === '1p')!);
    const dc = base.replace('.ac lin 3 1k 1Meg', '.op');
    const values: number[] = [];
    for (const parameter of ['', ' CDS=0', ' CDS=1p', ' CDS=10p']) {
      const result = await simulate(dc.replace(' CDS=1p', parameter));
      values.push(result.dc!.voltage('d'));
    }
    expect(values.every(value => Object.is(value, values[0]))).toBe(true);
    const tran = base.replace('.ac lin 3 1k 1Meg', '.tran 1n 10n');
    const omitted = await simulate(tran.replace(' CDS=1p', ''));
    const zero = await simulate(tran.replace(' CDS=1p', ' CDS=0'));
    expect(Array.from(zero.transient!.time)).toEqual(Array.from(omitted.transient!.time));
    expect(Array.from(zero.transient!.voltage('d'))).toEqual(Array.from(omitted.transient!.voltage('d')));
  });
  it('rejects deferred pole-zero analysis with nonzero CDS', async () => {
    const input = deck(rows.find(row => row.polarity === 1 && row.area === 1 && row.mult === 1 && row.cds === '1p')!);
    const pz = input.replace('.ac lin 3 1k 1Meg', '.pz g 0 d 0 vol pz');
    await expect(simulate(pz)).rejects.toThrow(InvalidCircuitError);
    await expect(simulate(pz)).rejects.toThrow(/\.pz.*JFET.*CDS.*J1/i);
    await expect(simulate(pz.replace(' CDS=1p', ' CDS=0'))).resolves.toBeDefined();
    await expect(simulate(pz.replace(' CDS=1p', ''))).resolves.toBeDefined();
  });
  it('rejects transient and noise with nonzero CDS', async () => {
    const base = deck(rows.find(row => row.polarity === 1 && row.area === 1 && row.mult === 1 && row.cds === '1p')!);
    for (const resistance of ['', ' RD=10 RS=20']) {
      const input = base.replace(' RD=10 RS=20', resistance);
      for (const analysis of ['.tran 1n 10n', '.tran 1n 10n uic', '.noise v(d) Vg dec 1 1k 1Meg']) {
        await expect(simulate(input.replace('.ac lin 3 1k 1Meg', analysis))).rejects.toThrow(InvalidCircuitError);
      }
    }
  });
});
