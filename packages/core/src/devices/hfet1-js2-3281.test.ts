import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';
import { evaluateHFET1, resolveHFET1Model } from './hfet1-model.js';

// MIT self-authored decks; ngspice-47 a80f6e3e95d51534905b1f23410a951802666656.
const deck = (params: string, gate: number, geometry: string, temp: number, analysis: string) => `HFETA JS2 #3281
VD d 0 0.1
VG g 0 ${gate}
VS s 0 0
Z1 d g s h ${geometry}
.model h nhfet level=5 ${params}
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

describe('HFETA second junction saturation density #3281', () => {
  it('matches identical ngspice OP and DC decks', async () => {
    const oracle: { params: string; gate: number; geometry: string; temp: number; analysis: string; sha256: string; rows: number[][] }[] =
      JSON.parse(readFileSync(new URL('./hfet1-js2-3281-oracle.json', import.meta.url), 'utf8'));
    const errors: number[] = [];
    const relatives: number[] = [];
    const losses: string[] = [];
    let maxKcl = 0;
    for (const ref of oracle) {
      const input = deck(ref.params, ref.gate, ref.geometry, ref.temp, ref.analysis === 'op' ? '.op' : '.dc VD 0.05 0.15 0.05');
      expect(createHash('sha256').update(input).digest('hex')).toBe(ref.sha256);
      const result = await simulate(input);
      const currents = ref.analysis === 'op'
        ? [[result.dc!.current('VD'), result.dc!.current('VG'), result.dc!.current('VS')]]
        : Array.from(result.dcSweep!.current('VD'), (value, i) => [value, result.dcSweep!.current('VG')[i], result.dcSweep!.current('VS')[i]]);
      expect(currents.length).toBe(ref.rows.length);
      ref.rows.forEach((row, i) => {
        maxKcl = Math.max(maxKcl, Math.abs(currents[i][0] + currents[i][1] + currents[i][2]));
        for (let j = 0; j < 3; j++) {
          const error = Math.abs(currents[i][j] - row[j + 1]);
          errors.push(error);
          if (row[j + 1] !== 0) relatives.push(error / Math.abs(row[j + 1]));
          if (!(error <= 1e-12 + 2e-5 * Math.abs(row[j + 1]))) losses.push(`${JSON.stringify(ref)} row=${i} terminal=${j} actual=${currents[i][j]} error=${error}`);
        }
      });
    }
    console.log(`HFETA JS2: ${oracle.length} decks, ${errors.length} current comparisons, max abs ${Math.max(...errors)}, RMS abs ${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)}, max relative ${Math.max(...relatives)}, RMS relative ${Math.sqrt(relatives.reduce((s, e) => s + e * e, 0) / relatives.length)}, max KCL ${maxKcl}, losses ${losses.length}`);
    expect(losses).toEqual([]);
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
  });

  it('preserves explicit defaults and independently controls each junction', async () => {
    const omitted = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5 } });
    const make = (JS2S: number, JS2D: number) => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, JS2S, JS2D } });
    expect(make(1.15e6, 1.15e6)).toEqual(omitted);
    const instance = { L: 1e-6, W: 10e-6 };
    const base = evaluateHFET1(0.6, 0.1, omitted, instance);
    const source = evaluateHFET1(0.6, 0.1, make(2e5, 1.15e6), instance);
    const drain = evaluateHFET1(0.6, 0.1, make(1.15e6, 5e6), instance);
    expect(source.gateSourceCurrent).not.toBe(base.gateSourceCurrent);
    expect(source.gateDrainCurrent).toBe(base.gateDrainCurrent);
    expect(drain.gateDrainCurrent).not.toBe(base.gateDrainCurrent);
    expect(drain.gateSourceCurrent).toBe(base.gateSourceCurrent);
    const a = await simulate(deck('', 0.6, 'L=1u W=10u', 27, '.op'));
    const b = await simulate(deck('js2s=1.15e6 js2d=1.15e6', 0.6, 'L=1u W=10u', 27, '.op'));
    for (const name of ['VD', 'VG', 'VS']) expect(a.dc!.current(name)).toBe(b.dc!.current(name));
  });

  it('rejects invalid densities structurally', () => {
    for (const key of ['JS2S', 'JS2D']) for (const value of [-1, Infinity, NaN]) {
      expect(() => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, [key]: value } })).toThrow(InvalidCircuitError);
    }
  });
});
