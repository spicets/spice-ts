import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

const reference = JSON.parse(readFileSync(new URL('../../../../benchmarks/reference/mos1-noise-nlev/reference.json', import.meta.url), 'utf8')) as {
  cases: Array<{ polarity: string; nlev: number; m: number; kf: number; deck: string; sha256: string;
    frequencies: number[]; output: number[]; input: number[] }>;
};

describe('MOS1 NLEV noise', () => {
  it('rejects invalid selectors with a structured circuit error', async () => {
    await expect(simulate(reference.cases[0].deck.replace('NLEV=0', 'NLEV=3'))).rejects.toBeInstanceOf(InvalidCircuitError);
  });
  it.each([0, 1, 2])('obeys MOS1 KF, AF and geometry laws for NLEV=%i', async nlev => {
    const base = reference.cases.find(c => c.polarity === 'n' && c.nlev === nlev && c.m === 1 && c.kf > 0)!.deck;
    const power = async (deck: string) => {
      const noisy = (await simulate(deck)).noise!.outputNoiseDensity;
      const quiet = (await simulate(deck.replace(/KF=[^ ]+/, 'KF=0'))).noise!.outputNoiseDensity;
      return noisy.map((value, i) => value * value - quiet[i] * quiet[i]);
    };
    const baseline = await power(base);
    const doubled = await power(base.replace('KF=1e-25', 'KF=2e-25'));
    expect(doubled[0] / baseline[0]).toBeCloseTo(2, 5);
    // Same total W/L and bias: per-instance W halved, M doubled. The MOS1
    // NLEV=0 denominator omits W, unlike NLEV=1 and NLEV=2.
    const split = await power(base.replace('W=10u L=1u M=1', 'W=5u L=1u M=2'));
    expect(split[0] / baseline[0]).toBeCloseTo(nlev === 1 ? 2 : 1, 4);
    const exponent = await power(base.replace('AF=1', 'AF=2'));
    expect(exponent[0] / exponent[1]).toBeCloseTo(nlev === 2 ? 100 : 10, 4);
    const splitExponent = await power(base.replace('AF=1', 'AF=2').replace('W=10u L=1u M=1', 'W=5u L=1u M=2'));
    expect(splitExponent[0] / exponent[0]).toBeCloseTo(nlev === 0 ? 0.5 : 1, 4);
    // Halving L and W keeps beta constant, so its only effect is the L^2 or WL denominator.
    const scaled = await power(base.replace('W=10u L=1u', 'W=5u L=0.5u'));
    expect(scaled[0] / baseline[0]).toBeCloseTo(4, 4);
  });

  it.each(reference.cases)('matches ngspice $polarity NLEV=$nlev M=$m KF=$kf', async referenceCase => {
    expect(createHash('sha256').update(referenceCase.deck).digest('hex')).toBe(referenceCase.sha256);
    const noise = (await simulate(referenceCase.deck)).noise!;
    expect(noise.frequencies).toHaveLength(referenceCase.frequencies.length);
    noise.frequencies.forEach((value, i) => expect(Math.abs(value / referenceCase.frequencies[i] - 1)).toBeLessThan(1e-14));
    expect(noise.frequencies.length).toBeGreaterThanOrEqual(3);
    for (const [actual, expected] of [
      [noise.outputNoiseDensity, referenceCase.output],
      [noise.inputNoiseDensity, referenceCase.input],
    ]) {
      expect(actual).toHaveLength(expected.length);
      actual.forEach((value, i) => {
        expect(Math.abs(value - expected[i]) / Math.max(Math.abs(expected[i]), 1e-30)).toBeLessThanOrEqual(0.01);
      });
    }
    expect(Number.isFinite(noise.integratedOutputNoise)).toBe(true);
    expect(Number.isFinite(noise.integratedInputNoise)).toBe(true);
  });
});
