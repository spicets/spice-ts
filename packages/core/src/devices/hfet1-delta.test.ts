import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';
import { resolveHFET1Model } from './hfet1-model.js';

// Self-authored MIT deck. ngspice-47 a80f6e3 HFETA source is Modified BSD.
const deck = (delta: string, gate: number, geometry: string, analysis: string) => `HFETA channel smoothing #3270
VD d 0 0.1
VG g 0 ${gate}
Z1 d g 0 h ${geometry}
.model h nhfet level=5 ${delta} js1s=0 js1d=0 rd=0 rs=0 rdi=0 rsi=0
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
${analysis}
.control
set numdgt=15
run
print i(vd)
.endc
.end
`;

describe('HFETA DELTA', () => {
  it('accepts explicit DELTA through public OP and DC', async () => {
    const op = await simulate(deck('delta=1', 0.1, 'L=1u W=10u', '.op'));
    const dc = await simulate(deck('delta=1', 0.1, 'L=1u W=10u', '.dc VD 0.05 0.15 0.05'));
    expect(Number.isFinite(op.dc!.current('VD'))).toBe(true);
    expect(dc.dcSweep!.current('VD')).toHaveLength(3);
    expect(dc.dcSweep!.current('VD').every(Number.isFinite)).toBe(true);
  });

  it('matches identical ngspice-47 decks at every OP and DC point', async () => {
    const oracle: { delta: number; gate: number; geometry: string; analysis: string; sha256: string; rows: number[][] }[] =
      JSON.parse(readFileSync(new URL('./hfet1-delta-oracle.json', import.meta.url), 'utf8'));
    expect(oracle).toHaveLength(36);
    const absolute: number[] = [];
    const relative: number[] = [];
    const losses: string[] = [];
    for (const reference of oracle) {
      const input = deck(`delta=${reference.delta}`, reference.gate, reference.geometry,
        reference.analysis === 'op' ? '.op' : '.dc VD 0.05 0.15 0.05');
      expect(createHash('sha256').update(input).digest('hex')).toBe(reference.sha256);
      const result = await simulate(input);
      const values = reference.analysis === 'op' ? [result.dc!.current('VD')] : result.dcSweep!.current('VD');
      const grid = reference.analysis === 'op' ? [0.1] : result.dcSweep!.sweepValues;
      expect(values).toHaveLength(reference.rows.length);
      reference.rows.forEach(([bias, expected], index) => {
        expect(grid[index]).toBeCloseTo(bias, 12);
        expect(Number.isFinite(values[index])).toBe(true);
        const error = Math.abs(values[index] - expected);
        absolute.push(error);
        relative.push(error / Math.abs(expected));
        if (error > 1e-12 + 1e-5 * Math.abs(expected)) losses.push(`${reference.delta}/${reference.gate}/${reference.geometry}/${reference.analysis}/${bias}: ${error}`);
      });
    }
    expect(absolute).toHaveLength(72);
    const rms = (xs: number[]) => Math.sqrt(xs.reduce((sum, x) => sum + x * x, 0) / xs.length);
    console.log(`HFETA DELTA ${absolute.length} matched: max/RMS absolute ${Math.max(...absolute)}/${rms(absolute)} A; max/RMS relative ${Math.max(...relative)}/${rms(relative)}; losses ${JSON.stringify(losses)}`);
    expect(losses).toEqual([]);
  });

  it('preserves the default and changes near-threshold current', async () => {
    const current = async (delta: string) => (await simulate(deck(delta, 0.1, 'L=1u W=10u', '.op'))).dc!.current('VD');
    const normal = await current('delta=3');
    expect(await current('')).toBe(normal);
    expect(Math.abs((await current('delta=1')) - normal)).toBeGreaterThan(Math.abs(normal) * 0.001);
  });

  it('rejects invalid and unrepresentable DELTA values with structured errors', () => {
    for (const delta of [0, -1, NaN, Infinity, -Infinity, 1e308, 1e-300]) {
      expect(() => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, DELTA: delta } })).toThrow(InvalidCircuitError);
    }
  });

  it.each(['-1', '0', '1e308'])('rejects DELTA=%s through public parsing', async (delta) => {
    await expect(simulate(deck(`delta=${delta}`, 0.1, 'L=1u W=10u', '.op'))).rejects.toBeInstanceOf(InvalidCircuitError);
  });
});
