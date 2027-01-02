import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

// Self-authored circuit, MIT. Two 1k resistors have Thevenin resistance 500 ohms.
const deck = (gain: string) => `Finite noise gain
V1 in 0 AC 1
E1 driven 0 in 0 ${gain}
R1 driven out 1k
R2 out 0 1k
.noise v(out) V1 lin 2 100 200
.end
`;
const outputReference = Math.sqrt(4 * 1.380649e-23 * (273.15 + 27) * 500);
const relative = (actual: number, expected: number) => Math.abs(actual / expected - 1);

describe('.noise finite transfer gains', () => {
  it.each(['1e160', '-1e160'])('preserves spectral densities for gain %s', async gain => {
    const noise = (await simulate(deck(gain))).noise!;
    for (let i = 0; i < 2; i++) {
      expect(relative(noise.outputNoiseDensity[i], outputReference)).toBeLessThan(1e-10);
      expect(noise.inputNoiseDensity[i]).toBeGreaterThan(0);
      expect(relative(noise.inputNoiseDensity[i], outputReference / 5e159)).toBeLessThan(1e-10);
    }
    // Integrated input power still underflows; this is not integration parity.
    expect(noise.integratedInputNoise).toBe(0);
  });

  it('retains the gain floor and ordinary integrated totals', async () => {
    const noise = (await simulate(deck('1e-12'))).noise!;
    expect(relative(noise.inputNoiseDensity[0], outputReference / 1e-10)).toBeLessThan(1e-10);
    expect(relative(noise.integratedOutputNoise!, outputReference * 10)).toBeLessThan(1e-10);
    expect(relative(noise.integratedInputNoise!, outputReference * 1e11)).toBeLessThan(1e-10);
  });

  it('preserves ordinary complex gain and frequency-dependent noise', async () => {
    const noise = (await simulate(deck('1').replace('.noise', 'C1 out 0 1u\n.noise'))).noise!;
    for (let i = 0; i < 2; i++) {
      const factor = Math.hypot(1, 2 * Math.PI * noise.frequencies[i] * 500 * 1e-6);
      expect(relative(noise.outputNoiseDensity[i], outputReference / factor)).toBeLessThan(1e-10);
      expect(relative(noise.inputNoiseDensity[i], outputReference * 2)).toBeLessThan(1e-10);
    }
  });

  it('rejects a genuinely non-finite transfer gain', async () => {
    const circuit = deck('1e308').replace('R1 driven out', 'E2 huge 0 driven 0 2\nR1 huge out');
    await expect(simulate(circuit)).rejects.toEqual(new InvalidCircuitError(
      ".noise input source 'V1' has non-finite gain to 'out'",
    ));
  });
});
