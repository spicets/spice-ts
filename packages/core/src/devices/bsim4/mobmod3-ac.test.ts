import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { BSIM4 } from './device.js';
import { cases } from './mobmod3-ac-vectors.js';

function exceedsComponentTolerance(error: number, reference: number): boolean {
  return error > Math.max(1e-12, 1e-6 * Math.abs(reference));
}

describe('BSIM4 MOBMOD=3 quasi-static AC', () => {
  it('rejects a five ppm component error', () => {
    const reference = -0.3599764324606227;
    expect(exceedsComponentTolerance(5e-6 * Math.abs(reference), reference)).toBe(true);
  });
  it('matches ngspice-47 complex common-source output and currents', async () => {
    let max = 0, sum = 0, count = 0;
    let opMax = 0, opSum = 0, opCount = 0;
    const losses: string[] = [];
    expect(cases).toHaveLength(8);
    for (const c of cases) {
      expect(c.rows).toHaveLength(3);
      for (const row of c.rows) {
        expect(row).toHaveLength(11);
        expect(row.every(Number.isFinite)).toBe(true);
      }
      expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
      const result = await simulate(c.deck);
      const op = [result.dc!.voltage('d'), ...['Vg', 'Vdd', 'Vs', 'Vb'].map(n => result.dc!.current(n))];
      expect(c.op).toHaveLength(6);
      for (let j = 0; j < op.length; j++) {
        expect(Number.isFinite(op[j])).toBe(true);
        const error = Math.abs(op[j] - c.op[j + 1]);
        opMax = Math.max(opMax, error); opSum += error * error; opCount++;
        if (exceedsComponentTolerance(error, c.op[j + 1])) losses.push(`${c.pol} ${c.temp} ${c.variant} OP ${j} actual=${op[j]} reference=${c.op[j + 1]} error=${error}`);
      }
      const ac = result.ac!;
      const vectors = [ac.voltage('d'), ...['Vg', 'Vdd', 'Vs', 'Vb'].map(n => ac.current(n))];
      expect(ac.frequencies).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(ac.frequencies[i] / c.rows[i][0]).toBeCloseTo(1, 12);
        for (let j = 0; j < vectors.length; j++) {
          const point = vectors[j][i];
          expect(Number.isFinite(point.magnitude) && Number.isFinite(point.phase)).toBe(true);
          const actual = [point.magnitude * Math.cos(point.phase * Math.PI / 180), point.magnitude * Math.sin(point.phase * Math.PI / 180)];
          for (let k = 0; k < 2; k++) {
            const reference = c.rows[i][1 + 2 * j + k];
            const error = Math.abs(actual[k] - reference);
            max = Math.max(max, error); sum += error * error; count++;
            if (exceedsComponentTolerance(error, reference)) losses.push(`${c.pol} ${c.temp} ${c.variant} ${i} ${j} ${k} actual=${actual[k]} reference=${reference} error=${error}`);
          }
        }
      }
      const phase = ac.voltage('d');
      expect(Math.abs(phase[2].phase - phase[0].phase)).toBeGreaterThan(0.1);
    }
    console.info(`MOBMOD3 OP ${opCount} components max=${opMax} rms=${Math.sqrt(opSum / opCount)}; AC ${cases.length} decks ${count} components max=${max} rms=${Math.sqrt(sum / count)}; losses=${losses.length}\n${losses.join('\n')}`);
    expect(opCount).toBe(40);
    expect(count).toBe(240);
    expect(losses).toEqual([]);
  }, 120_000);
  it.each(['tran', 'noise'])('retains %s rejection', analysis => {
    const device = new BSIM4('M', [0, 1, -1, -1], { version: '4.8.3', mobmod: 3 }, { l: 1e-6, w: 4e-6 }, 1);
    expect(() => device.assertAnalyses([analysis])).toThrow(UnsupportedModelParameterError);
  });
  it.each(['ACNQSMOD', 'TRNQSMOD'])('retains %s rejection', async parameter => {
    const deck = cases[0].deck.replace('MOBMOD=3 ', `MOBMOD=3 ${parameter}=1 `);
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('responds to capacitive loading at high frequency', async () => {
    const deck = cases[0].deck;
    const unloaded = (await simulate(deck)).ac!.voltage('d');
    const loaded = (await simulate(deck.replace('.ac dec', 'Cload d 0 1p\n.ac dec'))).ac!.voltage('d');
    expect(Math.abs(loaded[2].phase - unloaded[2].phase)).toBeGreaterThan(0.1);
  });
  it('retains default and MOBMOD0 AC behavior', async () => {
    const base = cases[0].deck.replace('MOBMOD=3 TEMPMOD=0 PERMOD=1 WPEMOD=0 ', '');
    const a = (await simulate(base)).ac!.voltage('d');
    const b = (await simulate(base.replace('LEVEL=54', 'LEVEL=54 MOBMOD=0'))).ac!.voltage('d');
    expect(a).toEqual(b);
  });
  it('distinguishes mobility law and changed degradation coefficients', async () => {
    const base = cases[0].deck;
    const changed = cases[1].deck;
    const voltage = async (deck: string) => (await simulate(deck)).ac!.voltage('d')[0].magnitude;
    const [mode3, changed3, mode0, mode2] = await Promise.all([
      voltage(base), voltage(changed), voltage(base.replace('MOBMOD=3 ', 'MOBMOD=0 ')),
      voltage(base.replace('MOBMOD=3 ', 'MOBMOD=2 ')),
    ]);
    expect(Math.abs(mode3 - changed3)).toBeGreaterThan(1e-5);
    expect(Math.abs(mode3 - mode0)).toBeGreaterThan(1e-5);
    expect(Math.abs(mode3 - mode2)).toBeGreaterThan(1e-5);
  });
  it.each(['TEMPMOD=1', 'PERMOD=0', 'WPEMOD=1', 'RGATEMOD=1', 'RBODYMOD=1'])('rejects unsupported %s AC combinations', async option => {
    const key = option.split('=')[0];
    const deck = cases[0].deck.replace(new RegExp(`${key}=\\d+`), option);
    const updated = deck === cases[0].deck ? deck.replace('MOBMOD=3 ', `MOBMOD=3 ${option} `) : deck;
    await expect(simulate(updated)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('rejects AC with extrinsic source/drain resistance', async () => {
    const deck = cases[0].deck.replace('MOBMOD=3 ', 'MOBMOD=3 RSH=10 ')
      .replace('L=1u W=4u', 'L=1u W=4u NRD=1 NRS=1');
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});
