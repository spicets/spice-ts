import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
const reference = JSON.parse(readFileSync(new URL('./diode-series-noise-fixtures/reference.json', import.meta.url), 'utf8')) as {
  cases: Array<{ resistance: number; area: number; multiplier: number; temperature: number;
    deck: string; spectra: number[][]; totals: number[] }>;
};

// PSD comparisons use 1% relative error and an absolute floor of 1e-36 V²/Hz.
const psdError = (actual: number, expected: number) =>
  Math.abs(actual * actual - expected * expected) / Math.max(expected * expected, 1e-36);

describe('diode series noise against ngspice-47', () => {
  it('matches identical-netlist spectra and integrated noise over the reference matrix', async () => {
    const errors: number[] = [];
    for (const fixture of reference.cases) {
      const noise = (await simulate(fixture.deck)).noise!;
      if (fixture === reference.cases[0]) {
        console.log('first case native output/input density', noise.outputNoiseDensity[0], noise.inputNoiseDensity[0]);
      }
      for (let i = 0; i < fixture.spectra.length; i++) {
        const [frequency, output, input] = fixture.spectra[i];
        expect(noise.frequencies[i]).toBe(frequency);
        errors.push(psdError(noise.outputNoiseDensity[i], output));
        errors.push(psdError(noise.inputNoiseDensity[i], input));
      }
      errors.push(psdError(noise.integratedOutputNoise!, fixture.totals[1]));
      errors.push(psdError(noise.integratedInputNoise!, fixture.totals[2]));
    }
    console.log('PSD max/RMS relative error', Math.max(...errors), Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length));
    expect(Math.max(...errors)).toBeLessThan(0.01);
  });

  it('matches an explicitly expanded resistor and junction network', async () => {
    const errors: number[] = [];
    for (const fixture of reference.cases) {
      const expanded = fixture.deck
        .replace(`D1 out 0 DMOD area=${fixture.area} m=${fixture.multiplier}`,
          `Rseries out prime ${fixture.resistance / (fixture.area * fixture.multiplier)}\nD1 prime 0 DMOD area=${fixture.area} m=${fixture.multiplier}`)
        .replace(`RS=${fixture.resistance}`, 'RS=0');
      const folded = (await simulate(fixture.deck)).noise!;
      const explicit = (await simulate(expanded)).noise!;
      folded.outputNoiseDensity.forEach((value, i) => expect(psdError(value, explicit.outputNoiseDensity[i])).toBeLessThan(0.01));
      // Suppress unrelated resistor noise and compare the external series
      // resistor's thermal contribution independently of junction shot/flicker.
      const isolated = expanded.replace('R1 in out 1k', 'R1 in out 1k noisy=0');
      const both = (await simulate(isolated)).noise!;
      const junction = (await simulate(isolated.replace(
        `Rseries out prime ${fixture.resistance / (fixture.area * fixture.multiplier)}`,
        `Rseries out prime ${fixture.resistance / (fixture.area * fixture.multiplier)} noisy=0`,
      ))).noise!;
      const shotOnly = (await simulate(isolated.replace(
        `Rseries out prime ${fixture.resistance / (fixture.area * fixture.multiplier)}`,
        `Rseries out prime ${fixture.resistance / (fixture.area * fixture.multiplier)} noisy=0`,
      ).replace('KF=1e-15', 'KF=0'))).noise!;
      const ac = (await simulate(isolated.replace(' AC 1\nR1', ' AC 0\nItest out prime DC 0 AC 1\nR1')
        .replace('.noise v(out) V1 lin 3 100 300 1', '.ac lin 3 100 300'))).ac!;
      for (let i = 0; i < fixture.spectra.length; i++) {
        const [, , , series, shot, flicker] = fixture.spectra[i];
        const seriesPsd = both.outputNoiseDensity[i] ** 2 - junction.outputNoiseDensity[i] ** 2;
        const junctionPsd = junction.outputNoiseDensity[i] ** 2;
        errors.push(Math.abs(seriesPsd - series ** 2) / Math.max(series ** 2, 1e-36));
        errors.push(Math.abs(junctionPsd - shot ** 2 - flicker ** 2) / Math.max(shot ** 2 + flicker ** 2, 1e-36));
        errors.push(Math.abs(shotOnly.outputNoiseDensity[i] ** 2 - shot ** 2) / Math.max(shot ** 2, 1e-36));
        errors.push(Math.abs(junctionPsd - shotOnly.outputNoiseDensity[i] ** 2 - flicker ** 2) / Math.max(flicker ** 2, 1e-36));
        const transferredThermal = 4 * 1.380649e-23 * (fixture.temperature + 273.15)
          / (fixture.resistance / (fixture.area * fixture.multiplier)) * ac.voltage('out')[i].magnitude ** 2;
        expect(Math.abs(seriesPsd - transferredThermal) / Math.max(transferredThermal, 1e-36)).toBeLessThan(1e-5);
      }
    }
    console.log('isolated series/junction PSD max/RMS relative error', Math.max(...errors), Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length));
    expect(Math.max(...errors)).toBeLessThan(0.01);
  });

  it('approaches the zero-RS result and retains expanded charged-diode noise', async () => {
    const deck = reference.cases[0].deck;
    const zero = (await simulate(deck.replace('RS=10', 'RS=0'))).noise!;
    const tiny = (await simulate(deck.replace('RS=10', 'RS=1e-8'))).noise!;
    tiny.outputNoiseDensity.forEach((value, i) => expect(psdError(value, zero.outputNoiseDensity[i])).toBeLessThan(1e-6));

    const charged = deck.replace('AF=1)', 'AF=1 CJO=1n)');
    const explicit = charged.replace('D1 out 0 DMOD area=1 m=1', 'Rseries out prime 10\nD1 prime 0 DMOD area=1 m=1')
      .replace('RS=10', 'RS=0');
    const actual = (await simulate(charged)).noise!;
    const expected = (await simulate(explicit)).noise!;
    actual.outputNoiseDensity.forEach((value, i) => expect(psdError(value, expected.outputNoiseDensity[i])).toBeLessThan(1e-6));
  });
});
