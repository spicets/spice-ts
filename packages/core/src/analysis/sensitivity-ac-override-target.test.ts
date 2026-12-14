import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { Resistor } from '../devices/resistor.js';
import { resolveOptions, type SensitivityAnalysis } from '../types.js';
import { solveSensitivity } from './sensitivity.js';

// Self-authored MIT deck, identical bytes to the ngspice-47 reference input.
const deck = `Independent RC sensitivity
V1 in 0 DC 0 AC 1
R1 in out 1k ac=2k
C1 out 0 100n
.sens v(out) ac dec 1 100 10k
.end
`;

describe('.sens AC explicit resistance target', () => {
  it('exposes an independent finite complex derivative', async () => {
    const result = (await simulate(deck)).sensitivity!;
    const entry = result.entries.find(e => e.device === 'R1' && e.parameter === 'acResistance');
    expect(entry).toBeDefined();
    expect(entry!.value).toBe(2000);
    expect(entry!.ac).toHaveLength(3);
    expect(entry!.ac!.every(v => Number.isFinite(v.real) && Number.isFinite(v.imaginary))).toBe(true);
    expect(entry!.ac!.some(v => v.real !== 0 || v.imaginary !== 0)).toBe(true);
  });

  it.each([1e-12, -1e-12])('returns a finite derivative for a tiny AC override %s', async resistance => {
    const result = (await simulate(deck.replace('ac=2k', `ac=${resistance}`))).sensitivity!;
    const value = result.entries.find(e => e.device === 'R1' && e.parameter === 'acResistance')!.ac![0];
    const omegaC = 2 * Math.PI * 100 * 100e-9;
    expect(Number.isFinite(value.real)).toBe(true);
    expect(Number.isFinite(value.imaginary)).toBe(true);
    expect(Math.abs(value.real)).toBeLessThan(1e-12);
    expect(Math.abs(value.imaginary + omegaC)).toBeLessThan(omegaC * 1e-5);
  });

  // ngspice-47 raw header: v(r1_ac), type voltage; physically V/ohm.
  // Each byte-identical input was run twice with ngspice -b -r; binary vectors matched.
  it.each([
    [1, [[-1.5304186825066683e-5, -5.993183416230472e-5], [-2.3739445452071906e-4, 5.470308261610798e-5], [-6.253120193537092e-6, 3.904070917692293e-5]]],
    [2.5, [[-3.8260467062666656e-5, -1.498295854057618e-4], [-5.934861363017977e-4, 1.3675770654027e-4], [-1.5632800483842733e-5, 9.760177294230733e-5]]],
  ])('matches native and analytic derivatives at amplitude %s', async (amplitude, native) => {
    const result = (await simulate(deck.replace('DC 0 AC 1', `DC 0 AC ${amplitude}`))).sensitivity!;
    expect(result.frequencies).toEqual([100, 1000, 10000]);
    const entry = result.entries.find(e => e.device === 'R1' && e.parameter === 'acResistance')!;
    const nominal = result.entries.find(e => e.device === 'R1' && e.parameter === 'resistance')!;
    for (let i = 0; i < native.length; i++) {
      const actual = entry.ac![i];
      const x = 2 * Math.PI * result.frequencies[i] * 100e-9 * 2000;
      const analytic = [-amplitude * 2 * x * x / (2000 * (1 + x * x) ** 2),
        -amplitude * x * (1 - x * x) / (2000 * (1 + x * x) ** 2)];
      for (const [j, value] of [actual.real, actual.imaginary].entries()) {
        const error = Math.abs(value - native[i][j]);
        expect(error).toBeLessThanOrEqual(1e-5 * Math.abs(native[i][j]) + 1e-10);
        expect(Math.abs(value - analytic[j])).toBeLessThanOrEqual(1e-5 * Math.abs(analytic[j]) + 1e-10);
      }
      expect(nominal.ac![i]).toEqual({ real: 0, imaginary: 0 });
    }
  });

  it('does not couple nominal and override values', async () => {
    const first = (await simulate(deck)).sensitivity!;
    const changed = (await simulate(deck.replace('out 1k ac=2k', 'out 4k ac=2k'))).sensitivity!;
    const override = (result: typeof first) => result.entries.find(e => e.device === 'R1' && e.parameter === 'acResistance')!;
    expect(override(changed)).toEqual(override(first));
    expect(changed.entries.find(e => e.device === 'R1' && e.parameter === 'resistance')!.value).toBe(4000);
    const negative = (await simulate(deck.replace('ac=2k', 'ac=-2k'))).sensitivity!;
    expect(override(negative).value).toBe(-2000);
    expect(override(negative).ac!.every(v => Number.isFinite(v.real) && Number.isFinite(v.imaginary))).toBe(true);
  });

  it('keeps the existing targets when no override is given', async () => {
    const entries = (await simulate(deck.replace(' ac=2k', ''))).sensitivity!.entries
      .filter(e => e.device === 'R1');
    expect(entries.map(e => e.parameter)).toEqual(['resistance', 'multiplier', 'scale']);
  });

  it('restores the same compiled resistor state on repeated requests', () => {
    const compiled = parse(deck.replace('ac=2k', 'ac=2k tc1=0.001 dtemp=10')).compile();
    const resistor = compiled.devices.find(d => d instanceof Resistor) as Resistor;
    const before = [resistor.getParameter(), resistor.acResistance, resistor.acConductance,
      resistor.resistance, resistor.conductance, resistor.getCircuitTemperature()];
    const analysis = compiled.analyses.find(a => a.type === 'sens') as SensitivityAnalysis;
    const options = resolveOptions({});
    const first = solveSensitivity(compiled, analysis, options);
    expect(solveSensitivity(compiled, analysis, options)).toEqual(first);
    expect(compiled.devices).toContain(resistor);
    expect([resistor.getParameter(), resistor.acResistance, resistor.acConductance,
      resistor.resistance, resistor.conductance, resistor.getCircuitTemperature()]).toEqual(before);
  });
});
