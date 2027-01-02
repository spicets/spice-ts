import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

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
  });
});
