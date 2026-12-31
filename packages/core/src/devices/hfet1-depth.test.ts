import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { resolveHFET1Model } from './hfet1-model.js';

// Self-authored deck, MIT license. ngspice-47 source: https://github.com/ngspice/ngspice/tree/a80f6e3/src/spicelib/devices/hfet1 (Modified BSD).
const deck = (depth: string, gate: number, analysis = '.op') => `HFETA channel depth #3262
VD d 0 0.1
VG g 0 ${gate}
Z1 d g 0 h L=1u W=10u
.model h nhfet level=5 ${depth} js1s=0 js1d=0
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
${analysis}
.control
set numdgt=15
run
print i(vd) i(vg)
.endc
.end
`;

describe('HFETA channel depth', () => {
  it('accepts explicit non-default channel depths in public operating point decks', async () => {
    const result = await simulate(deck('di=6e-8 deltad=0', 0.2));
    expect(Number.isFinite(result.dc!.current('VD'))).toBe(true);
  });

  it('matches identical ngspice-47 OP and DC decks', async () => {
    const oracle: { depth: string; gate: number; analysis: string; sha256: string; rows: number[][] }[] =
      JSON.parse(readFileSync(new URL('./hfet1-depth-oracle.json', import.meta.url), 'utf8'));
    const errors: number[] = [];
    const relative: number[] = [];
    for (const reference of oracle) {
      const input = deck(reference.depth, reference.gate, reference.analysis === 'op' ? '.op' : '.dc VD 0.05 0.15 0.05');
      expect(createHash('sha256').update(input).digest('hex')).toBe(reference.sha256);
      const result = await simulate(input);
      const actual = reference.analysis === 'op' ? [result.dc!.current('VD')] : result.dcSweep!.current('VD');
      expect(actual.length).toBe(reference.rows.length);
      reference.rows.forEach((row, i) => {
        const error = Math.abs(actual[i] - row[1]);
        errors.push(error);
        relative.push(error / Math.abs(row[1]));
        expect(error).toBeLessThanOrEqual(1e-12 + 1e-5 * Math.abs(row[1]));
      });
    }
    console.log(`HFETA depth: ${errors.length} matched, max absolute ${Math.max(...errors)}, RMS absolute ${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)}, max relative ${Math.max(...relative)}, RMS relative ${Math.sqrt(relative.reduce((s, e) => s + e * e, 0) / relative.length)}`);
  });

  it('preserves explicit defaults and changes current with depth', async () => {
    const current = async (depth: string) => (await simulate(deck(depth, 0.3))).dc!.current('VD');
    expect(await current('di=4e-8 deltad=4.5e-9')).toBe(await current(''));
    expect(await current('di=6e-8 deltad=0')).not.toBe(await current('di=2e-8 deltad=1e-8'));
  });

  it('rejects invalid and unrepresentable depth', () => {
    const invalid: Record<string, number>[] = [{ DI: 0, DELTAD: 0 }, { DI: -1 }, { DELTAD: -1 }, { DI: Infinity }, { DELTAD: NaN }, { DI: 1e308, DELTAD: 1e308 }];
    for (const params of invalid) {
      expect(() => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, ...params } })).toThrow();
    }
    expect(resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, DI: 0, DELTAD: 1e-8 } }).DI).toBe(0);
  });

  it('rejects nonrepresentable density and accepts TEMP and DTEMP controls', async () => {
    await expect(simulate(deck('di=1e-310 deltad=0', 0.2))).rejects.toThrow(/carrier density/);
    const input = deck('di=6e-8 deltad=0', 0.2);
    const hot = await simulate(input.replace('W=10u', 'W=10u TEMP=85'));
    const offset = await simulate(input.replace('W=10u', 'W=10u DTEMP=58'));
    expect(Number.isFinite(hot.dc!.current('VD'))).toBe(true);
    expect(offset.dc!.current('VD')).toBe(hot.dc!.current('VD'));
  });

  it.each(['.ac lin 1 1k 1k', '.tran 1n 3n'])('rejects unvalidated depth dynamics for %s', async (analysis) => {
    await expect(simulate(deck('di=6e-8 deltad=0', 0.2, analysis))).rejects.toThrow(/only for OP\/DC/);
  });
});
