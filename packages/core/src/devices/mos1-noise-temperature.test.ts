import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const reference = JSON.parse(readFileSync(new URL('../../../../benchmarks/reference/mos1-noise-temperature/reference.json', import.meta.url), 'utf8')) as {
  cases: Array<{ polarity: string; nlev: number; setting: string; deck: string; sha256: string;
    frequencies: number[]; output: number[]; input: number[] }>;
};

describe('MOS1 noise temperature', () => {
  it.each(reference.cases)('matches ngspice $polarity NLEV=$nlev $setting', async c => {
    expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
    const noise = (await simulate(c.deck)).noise!;
    expect(noise.frequencies).toHaveLength(c.frequencies.length);
    noise.frequencies.forEach((value, i) => expect(Math.abs(value / c.frequencies[i] - 1)).toBeLessThan(1e-14));
    expect(noise.frequencies.length).toBeGreaterThanOrEqual(3);
    for (const [actual, expected] of [[noise.outputNoiseDensity, c.output], [noise.inputNoiseDensity, c.input]]) {
      expect(actual).toHaveLength(expected.length);
      actual.forEach((value, i) => expect(Math.abs(value - expected[i]) / Math.max(Math.abs(expected[i]), 1e-30)).toBeLessThanOrEqual(0.01));
    }
    expect(Number.isFinite(noise.integratedOutputNoise)).toBe(true);
    expect(Number.isFinite(noise.integratedInputNoise)).toBe(true);
  });

  it('gives TEMP precedence over DTEMP', async () => {
    const c = reference.cases.find(c => c.setting === 'temp-wins')!;
    const withBoth = (await simulate(c.deck)).noise!;
    const withTemp = (await simulate(c.deck.replace(' DTEMP=50', ''))).noise!;
    expect(withBoth.outputNoiseDensity).toEqual(withTemp.outputNoiseDensity);
    expect(withBoth.inputNoiseDensity).toEqual(withTemp.inputNoiseDensity);
  });

  it('preserves the default 27 C result', async () => {
    const c = reference.cases.find(c => c.setting === 'dtemp')!;
    const defaultDeck = c.deck.replace(' DTEMP=50', '').replace('.options TEMP=27\n', '');
    const a = (await simulate(defaultDeck)).noise!;
    const b = (await simulate(defaultDeck.replace('.noise', '.options TEMP=27\n.noise'))).noise!;
    expect(a.outputNoiseDensity).toEqual(b.outputNoiseDensity);
    expect(a.inputNoiseDensity).toEqual(b.inputNoiseDensity);
  });

  it('rejects invalid temperatures', async () => {
    const c = reference.cases[0];
    await expect(simulate(c.deck.replace('TEMP=0', 'TEMP=-274'))).rejects.toThrow();
  });
});
