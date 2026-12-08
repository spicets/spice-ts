import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

type Kind = 'SW' | 'CSW';

// The 1k load is noiseless. Ideal sources and switch controls add no noise.
const deck = (kind: Kind, on: boolean, temperature: number): string => `Switch thermal noise
Vin in 0 dc 0 ac 1
${kind === 'SW' ? `Vctl ctl 0 ${on ? 1 : 0}\nS1 in out ctl 0 sm` : `Vctl ctl 0 ${on ? 1 : 0}\nVsense ctl sense 0\nW1 in out Vsense sm\nRctl sense 0 1 noisy=0`}
Rload out 0 1k noisy=0
.model sm ${kind} ${kind === 'SW' ? 'VT=0.5' : 'IT=0.5'} RON=100 ROFF=1meg
.temp ${temperature}
.noise v(out) Vin dec 1 100 10000
.end
`;

describe('switch thermal noise temperature', () => {
  it.each(['SW', 'CSW'] as const)('%s follows absolute temperature', async kind => {
    const cold = (await simulate(deck(kind, true, 0))).noise!;
    const nominal = (await simulate(deck(kind, true, 27))).noise!;
    expect(cold.outputNoiseDensity[0] / nominal.outputNoiseDensity[0]).toBeCloseTo(Math.sqrt(273.15 / 300.15), 10);
  });
});
