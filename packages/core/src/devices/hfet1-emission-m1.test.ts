import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';
import { evaluateHFET1, resolveHFET1Instance, resolveHFET1Model } from './hfet1-model.js';

// MIT-authored identical decks; native reference ngspice-47 a80f6e3, Modified BSD.
const deck = (p: string, d: number, t: number, kind: string) => `HFETA emission coefficients #3274
VD d 0 ${d}
VG g 0 ${kind === 'reverse' ? '-0.5' : '0.4'}
VS s 0 0
Z1 d g s h L=1u W=10u
.model h nhfet level=5 ${p}
.temp ${t}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
${kind === 'dc' ? '.dc VG 0.2 0.6 0.2' : '.op'}
.control
set numdgt=15
run
print i(vd) i(vg) i(vs)
.endc
.end
`;

describe('HFETA M1S/M1D', () => {
  it.each(['m1s=1.1', 'm1d=1.7', 'm1s=1.1 m1d=1.7'])('accepts %s via simulate', async (p) => {
    const result = await simulate(deck(p, 0.1, 27, 'op'));
    expect(Number.isFinite(result.dc!.current('VD'))).toBe(true);
  });

  it('matches native terminal currents on identical OP/DC decks', async () => {
    const oracle: { parameters: string; drain: number; temp: number; kind: string; sha256: string; rows: number[][] }[] = JSON.parse(readFileSync(new URL('./hfet1-emission-m1-oracle.json', import.meta.url), 'utf8'));
    expect(oracle).toHaveLength(36);
    const errors: number[] = [];
    const losses: string[] = [];
    let maxKcl = 0;
    for (const ref of oracle) {
      const input = deck(ref.parameters, ref.drain, ref.temp, ref.kind);
      expect(createHash('sha256').update(input).digest('hex')).toBe(ref.sha256);
      const result = await simulate(input);
      const currents = ['VD', 'VG', 'VS'].map((name) => ref.kind === 'dc' ? result.dcSweep!.current(name) : [result.dc!.current(name)]);
      const grid = ref.kind === 'dc' ? result.dcSweep!.sweepValues : [ref.kind === 'reverse' ? -0.5 : 0.4];
      expect(grid).toHaveLength(ref.rows.length);
      ref.rows.forEach(([bias, ...expected], index) => {
        expect(grid[index]).toBeCloseTo(bias, 12);
        const actual = currents.map((v) => v[index]);
        maxKcl = Math.max(maxKcl, Math.abs(actual.reduce((sum, v) => sum + v, 0)));
        expected.forEach((value, terminal) => {
          const error = Math.abs(actual[terminal] - value);
          expect(Number.isFinite(error)).toBe(true);
          errors.push(error);
          if (error > 1e-12 + 2e-5 * Math.abs(value)) losses.push(`${ref.parameters}/${ref.drain}/${ref.temp}/${ref.kind}/${bias}/${terminal}: ${error} (reference ${value})`);
        });
      });
    }
    const rms = Math.sqrt(errors.reduce((sum, x) => sum + x * x, 0) / errors.length);
    console.log(`HFETA M1 ${errors.length} matched terminal currents max/RMS ${Math.max(...errors)}/${rms} A; max KCL ${maxKcl}; losses ${JSON.stringify(losses)}`);
    expect(errors).toHaveLength(180);
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
    expect(losses).toEqual([]);
  });

  it('keeps defaults, independently changes each junction, and yields finite derivatives', () => {
    const model = (params: Record<string, number>) => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, ...params } });
    const instance = resolveHFET1Instance({ L: 1e-6, W: 10e-6 });
    const sample = (params: Record<string, number>) => evaluateHFET1(0.4, 0.1, model(params), instance);
    const base = sample({});
    expect(sample({ M1S: 1.32, M1D: 1.32 })).toEqual(base);
    const source = sample({ M1S: 1.1 });
    const drain = sample({ M1D: 1.7 });
    expect(Math.abs(source.gateSourceCurrent - base.gateSourceCurrent)).toBeGreaterThan(1e-12);
    expect(source.gateDrainCurrent).toBe(base.gateDrainCurrent);
    expect(Math.abs(drain.gateDrainCurrent - base.gateDrainCurrent)).toBeGreaterThan(1e-12);
    expect(drain.gateSourceCurrent).toBe(base.gateSourceCurrent);
    for (const point of [base, source, drain, sample({ M1S: 1.1, M1D: 1.7 })]) {
      expect(Object.values(point).every(Number.isFinite)).toBe(true);
    }
  });

  it('rejects nonfinite emission parameters with structured errors', () => {
    for (const name of ['M1S', 'M1D']) {
      for (const value of [NaN, Infinity, -Infinity]) {
        expect(() => resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, [name]: value } })).toThrow(InvalidCircuitError);
      }
    }
  });

  it('rejects singular forward-bias emission state without forbidding reverse bias', () => {
    const instance = resolveHFET1Instance({ L: 1e-6, W: 10e-6 });
    for (const name of ['M1S', 'M1D']) {
      const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, [name]: 0 } });
      expect(Object.values(evaluateHFET1(-0.5, 0.1, model, instance)).every(Number.isFinite)).toBe(true);
      expect(() => evaluateHFET1(0.4, 0.1, model, instance)).toThrow(InvalidCircuitError);
    }
  });
});
