import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Original MIT decks; oracle provenance is recorded in benchmarks/semiconductor-differential-noise.md.
const bjt = (output: string) => `* MIT original BJT differential noise
VCC vcc 0 5
VIN in 0 DC 0.8 AC 1
VBIAS bias 0 0.8
R1 vcc outp 2k
R2 vcc outn 2k
RE emit 0 1k
Q1 outp in emit QMOD
Q2 outn bias emit QMOD
.model QMOD NPN (IS=1e-14 BF=100)
.noise v(${output}) VIN dec 3 100 10k
.end
`;
const mos = (output: string) => `* MIT original MOS1 differential noise
VDD vdd 0 5
VIN in 0 DC 2 AC 1
R1 vdd outp 2k
R2 outn 0 1k
M1 outp in outn outn MMOD W=10u L=1u
.model MMOD NMOS (LEVEL=1 VTO=0.7 KP=200u LAMBDA=0.02)
.noise v(${output}) VIN dec 3 100 10k
.end
`;

describe('semiconductor differential noise', () => {
  it.each([
    ['BJT', bjt, 1.803892873138443e-8, 2.308112727974961e-9, 1.794850746658917e-6, 2.296543167760976e-7],
    ['MOS1', mos, 8.154593731810237e-9, 4.518990174036683e-9, 8.113718317859577e-7, 4.496338451574758e-7],
  ] as const)('matches ngspice-47 for %s differential output', async (_name, deck, out, input, outTotal, inputTotal) => {
    const result = (await simulate(deck('outp,outn'))).noise!;
    const match = (actual: number[], expected: number) => {
      expect(actual).toHaveLength(7);
      expect(Math.max(...actual.map(v => Math.abs(v - expected))) / Math.max(1e-12, Math.abs(expected))).toBeLessThanOrEqual(0.01);
    };
    match(result.outputNoiseDensity, out);
    match(result.inputNoiseDensity, input);
    expect(Math.abs(result.integratedOutputNoise! - outTotal) / Math.max(1e-12, outTotal)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(result.integratedInputNoise! - inputTotal) / Math.max(1e-12, inputTotal)).toBeLessThanOrEqual(0.01);
  });

  it.each([['BJT', bjt], ['MOS1', mos]] as const)('preserves %s output invariants', async (_name, deck) => {
    const forward = (await simulate(deck('outp,outn'))).noise!;
    const reverse = (await simulate(deck('outn,outp'))).noise!;
    expect(reverse.outputNoiseDensity).toEqual(forward.outputNoiseDensity);
    expect(reverse.inputNoiseDensity).toEqual(forward.inputNoiseDensity);
    expect(reverse.integratedOutputNoise).toBe(forward.integratedOutputNoise);
    expect(reverse.integratedInputNoise).toBe(forward.integratedInputNoise);
    const single = (await simulate(deck('outp'))).noise!;
    const ground = (await simulate(deck('outp,0'))).noise!;
    expect(ground.outputNoiseDensity).toEqual(single.outputNoiseDensity);
    expect(ground.inputNoiseDensity).toEqual(single.inputNoiseDensity);
    expect(ground.integratedOutputNoise).toBe(single.integratedOutputNoise);
    expect(ground.integratedInputNoise).toBe(single.integratedInputNoise);
    const same = await simulate(deck('outp,outp'));
    expect(same.warnings[0]?.code).toBe('noise-degenerate-output');
    expect(same.noise!.outputNoiseDensity).toEqual(Array(7).fill(0));
    expect(same.noise!.inputNoiseDensity).toEqual(Array(7).fill(0));
    expect(same.noise!.integratedOutputNoise).toBe(0);
    expect(same.noise!.integratedInputNoise).toBe(0);
  });

  it.each([['BJT', bjt], ['MOS1', mos]] as const)('uses the existing zero-gain floor for %s', async (_name, deck) => {
    const isolated = deck('outp,outn').replace('.noise ', 'VTEST isolated 0 AC 1\n.noise ')
      .replace(' VIN dec', ' VTEST dec');
    const result = (await simulate(isolated)).noise!;
    result.outputNoiseDensity.forEach((value, i) => {
      expect(result.inputNoiseDensity[i] / value).toBeCloseTo(1e10, 4);
    });
  });
});
