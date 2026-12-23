import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47 -b, noise v(out) Vgate dec 1 100 10k.
// Fixed gate before implementation: 1% relative plus 1e-18 V/sqrt(Hz).
it('matches ngspice-47 MES channel and load resistor thermal noise', async () => {
  const deck = `
    VDD vdd 0 DC 5
    Vgate gate 0 DC -1 AC 1
    Rload vdd out 1k
    Z1 out gate 0 MOD 1
    .model MOD NMF (LEVEL=1 VTO=-2 BETA=1m LAMBDA=0.02 KF=0 AF=1)
    .noise v(out) Vgate dec 1 100 10k
  `;
  const noise = (await simulate(deck)).noise!;
  const reference = 5.646264483375e-9;
  expect(noise.outputNoiseDensity).toHaveLength(3);
  for (const actual of noise.outputNoiseDensity) {
    expect(Math.abs(actual - reference)).toBeLessThan(reference * 0.01 + 1e-18);
  }
});
