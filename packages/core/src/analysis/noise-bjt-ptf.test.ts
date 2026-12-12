import { describe, expect, it } from 'vitest';
import { BJT } from '../devices/bjt.js';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions } from '../types.js';
import { buildACRHS, createLinearizedFrequencySystem } from './ac.js';
import { solveDCOperatingPoint } from './dc.js';

// Self-authored circuits, MIT. Oracle: ngspice-47, numdgt=12, identical deck.
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtnoise.c
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtacld.c
const deck = (kind: 'NPN' | 'PNP', bias: number, ptf = 60, kf = 0) => `
VDD vdd 0 ${kind === 'NPN' ? 5 : -5}
VIN in 0 DC ${kind === 'NPN' ? bias : -bias} AC 1
RB in base 1k
RC vdd out 1k
Q1 out base 0 QMOD
.model QMOD ${kind} (IS=1e-14 BF=100 TF=1n PTF=${ptf} CJC=10p KF=${kf})
.noise v(out) VIN dec 1 1Meg 1G
`;

const references = [
  ['NPN', 0.6, [1.830127306596e-8, 7.647456917479e-9, 2.513384708147e-9, 5.127228054225e-10], [4.465674285548e-9, 4.571136874035e-9, 7.674885513535e-9, 1.334423420621e-8]],
  ['NPN', 0.65, [6.530166980598e-8, 1.017522112721e-8, 3.350191213395e-9, 5.387386586827e-10], [4.382307577518e-9, 4.527679606497e-9, 1.136573483372e-8, 5.887623261946e-8]],
  ['PNP', 0.6, [1.830127272564e-8, 7.647456871854e-9, 2.513384706088e-9, 5.127228084506e-10], [4.465674293781e-9, 4.571136882672e-9, 7.674885488363e-9, 1.334423400910e-8]],
  ['PNP', 0.65, [6.530166915639e-8, 1.017522111172e-8, 3.350191195699e-9, 5.387386562705e-10], [4.382307573699e-9, 4.527679601125e-9, 1.136573475978e-8, 5.887623159193e-8]],
] as const;

describe('BJT excess-phase noise', () => {
  it.each(references)('matches ngspice %s at bias %s', async (kind, bias, output, input) => {
    const noise = (await simulate(deck(kind, bias))).noise!;
    expect(noise.frequencies).toEqual([1e6, 1e7, 1e8, 1e9]);
    // All oracle densities exceed 1e-12 V/sqrt(Hz); no floor exclusions.
    const errors = [noise.outputNoiseDensity, noise.inputNoiseDensity].flatMap((values, i) =>
      values.map((value, j) => Math.abs(value / (i === 0 ? output[j] : input[j]) - 1)));
    expect(Math.max(...errors)).toBeLessThan(0.01);
  });

  it('distinguishes delayed transfer and preserves omitted PTF=0', async () => {
    const delayed = (await simulate(deck('NPN', 0.65))).noise!;
    const zeroDeck = deck('NPN', 0.65, 0);
    const zero = (await simulate(zeroDeck)).noise!;
    const omitted = (await simulate(zeroDeck.replace(' PTF=0', ''))).noise!;
    expect(zero).toEqual(omitted);
    expect(Math.abs(zero.outputNoiseDensity[2] / 2.494800047112e-9 - 1)).toBeLessThan(1e-6);
    expect(Math.abs(delayed.outputNoiseDensity[2] / zero.outputNoiseDensity[2] - 1)).toBeGreaterThan(0.1);
  });

  it('retains base flicker noise', async () => {
    const baseline = (await simulate(deck('NPN', 0.65))).noise!;
    const flicker = (await simulate(deck('NPN', 0.65, 60, 1e-8))).noise!;
    expect(flicker.outputNoiseDensity[0]).toBeGreaterThan(baseline.outputNoiseDensity[0]);
  });

  it('rejects nonfinite PTF', () => {
    expect(() => new BJT('Q1', [0, 1, -1], { TF: 1e-9, PTF: Infinity })).toThrow(/finite BJT PTF/);
  });

  it('does not accumulate stamps across frequency solves', async () => {
    const full = (await simulate(deck('NPN', 0.65))).noise!;
    const one = (await simulate(deck('NPN', 0.65).replace('dec 1 1Meg 1G', 'dec 1 100Meg 100Meg'))).noise!;
    expect(one.outputNoiseDensity[0]).toBeCloseTo(full.outputNoiseDensity[2], 18);
    expect(one.inputNoiseDensity[0]).toBeCloseTo(full.inputNoiseDensity[2], 18);
  });

  it('repeats a frequency on the same factored system without accumulating stamps', () => {
    const compiled = parseTitleless(deck('NPN', 0.65)).compile();
    const options = resolveOptions();
    const { assembler } = solveDCOperatingPoint(compiled, options);
    const system = createLinearizedFrequencySystem(compiled, options, assembler.solution);
    const rhs = buildACRHS(compiled);
    const omega = 2 * Math.PI * 1e8;
    system.factorize(omega);
    const first = system.solveFactored(rhs);
    system.factorize(2 * Math.PI * 1e9);
    system.factorize(omega);
    expect(system.solveFactored(rhs)).toEqual(first);
  });
});
