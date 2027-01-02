import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { simulate } from '../simulate.js';
import { resolveHFET1Model } from './hfet1-model.js';

// Self-authored MIT deck, run identically on source-pinned ngspice-47 a80f6e3e95d51534905b1f23410a951802666656.
const deck = (epsi: string, gate: number, temp: number, analysis: string) => `HFETA EPSI #3272
VD d 0 0.1
VG g 0 ${gate}
VS s 0 0
Z1 d g s h L=1u W=10u
.model h nhfet level=5 epsi=${epsi} js1s=0 js1d=0
.temp ${temp}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
${analysis}
.control
set numdgt=15
run
print i(vd) i(vg) i(vs)
.endc
.end
`;

describe('HFETA channel permittivity', () => {
  it('matches identical ngspice OP and DC decks at nominal and nonnominal temperatures', async () => {
    const oracle: { epsi: string; gate: number; temp: number; analysis: string; sha256: string; rows: number[][] }[] =
      JSON.parse(readFileSync(new URL('./hfet1-epsi-oracle.json', import.meta.url), 'utf8'));
    const errors: number[] = [];
    const relatives: number[] = [];
    let maxKcl = 0;
    for (const reference of oracle) {
      const input = deck(reference.epsi, reference.gate, reference.temp, reference.analysis === 'op' ? '.op' : '.dc VD 0.05 0.15 0.05');
      expect(createHash('sha256').update(input).digest('hex')).toBe(reference.sha256);
      const result = await simulate(input);
      const currents = reference.analysis === 'op'
        ? [[result.dc!.current('VD'), result.dc!.current('VG'), result.dc!.current('VS')]]
        : Array.from(result.dcSweep!.current('VD'), (value, i) => [value, result.dcSweep!.current('VG')[i], result.dcSweep!.current('VS')[i]]);
      expect(currents.length).toBe(reference.rows.length);
      reference.rows.forEach((row, i) => {
        const kcl = Math.abs(currents[i][0] + currents[i][1] + currents[i][2]);
        maxKcl = Math.max(maxKcl, kcl);
        expect(kcl).toBeLessThanOrEqual(1e-12);
        for (let j = 0; j < 3; j++) {
          const error = Math.abs(currents[i][j] - row[j + 1]);
          errors.push(error);
          if (row[j + 1] !== 0) relatives.push(error / Math.abs(row[j + 1]));
          expect(error).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(row[j + 1]));
        }
      });
    }
    console.log(`HFETA EPSI: ${oracle.length} decks, ${errors.length} current comparisons, max abs ${Math.max(...errors)}, RMS abs ${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)}, max relative ${Math.max(...relatives)}, RMS relative ${Math.sqrt(relatives.reduce((s, e) => s + e * e, 0) / relatives.length)}, max KCL ${maxKcl}`);
  });

  it('preserves defaults and isolates two independently parameterized models', async () => {
    const base = deck('1.0841057991999999e-10', 0.3, 27, '.op');
    const explicit = await simulate(base);
    const omitted = await simulate(base.replace('epsi=1.0841057991999999e-10 ', ''));
    expect(explicit.dc!.current('VD')).toBeCloseTo(omitted.dc!.current('VD'), 18);
    expect(resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, EPSI: 12.244 * 8.85418e-12 } }))
      .toEqual(resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5 } }));
    const first = await simulate(deck('8e-11', 0.3, 27, '.op'));
    const second = await simulate(deck('1.5e-10', 0.3, 27, '.op'));
    const combined = `HFETA isolation #3272
VDA da 0 0.1
VDB db 0 0.1
VG g 0 0.3
ZA da g 0 ha L=1u W=10u
ZB db g 0 hb L=1u W=10u
.model ha nhfet level=5 epsi=8e-11 js1s=0 js1d=0
.model hb nhfet level=5 epsi=1.5e-10 js1s=0 js1d=0
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.end
`;
    const pair = await simulate(combined);
    expect(pair.dc!.current('VDA')).toBeCloseTo(first.dc!.current('VD'), 12);
    expect(pair.dc!.current('VDB')).toBeCloseTo(second.dc!.current('VD'), 12);
    expect(first.dc!.current('VD')).not.toBe(second.dc!.current('VD'));
  });

  it('rejects invalid and unrepresentable permittivity with typed errors', async () => {
    for (const epsi of [0, -1, Infinity, NaN, 1e-320]) {
      expect(() => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, EPSI: epsi } })).toThrow(InvalidCircuitError);
    }
    await expect(simulate(deck('1e308', 0.3, 27, '.op'))).rejects.toThrow(InvalidCircuitError);
  });

  it.each(['.op', '.dc VD 0.05 0.15 0.05'])('rejects overflowing channel states for %s', async (analysis) => {
    await expect(simulate(deck('1e100', 0.3, 27, analysis))).rejects.toThrow(InvalidCircuitError);
  });

  it.each(['.ac lin 1 1k 1k', '.tran 1n 3n'])('accepts parsed default EPSI dynamics for %s', async (analysis) => {
    const explicit = deck('1.0841057991999999e-10', 0.3, 27, analysis);
    const omitted = explicit.replace('epsi=1.0841057991999999e-10 ', '');
    const expected = await simulate(omitted);
    const result = await simulate(explicit);
    if (analysis.startsWith('.ac')) {
      expect(result.ac!.frequencies).toEqual(expected.ac!.frequencies);
      expect(result.ac!.voltage('d')).toHaveLength(1);
    } else {
      expect(result.transient!.time.length).toBeGreaterThan(1);
      expect(expected.transient!.time.length).toBeGreaterThan(1);
    }
  });

  it.each(['.ac lin 1 1k 1k', '.tran 1n 3n'])('rejects nondefault EPSI dynamics for %s', async (analysis) => {
    for (const epsi of ['8e-11', '1.0841057992000003e-10', '1.0841057991999995e-10']) {
      await expect(simulate(deck(epsi, 0.3, 27, analysis))).rejects.toThrow(UnsupportedModelParameterError);
    }
  });
});
