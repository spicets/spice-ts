import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT probe, compared with ngspice-47; issue #2848.
const deck = (z: string) => `T fractional native oracle
V1 in 0 AC 1
T1 in 0 out 0 Z0=${z} TD=250n
R1 out 0 5.5k
.ac lin 1 1Meg 1Meg
.end`;

describe('lossless T fractional native literals', () => {
  it('parses 5.5k5 as 5500 and matches the decimal AC result', async () => {
    expect(parse(deck('5.5k5')).compile().devices.find(d => d.name === 'T1')).toMatchObject({ impedance: 5500 });
    const values = await Promise.all(['5.5k5', '5500'].map(async z => {
      const { magnitude, phase } = (await simulate(deck(z))).ac!.voltage('out')[0];
      return [magnitude * Math.cos(phase * Math.PI / 180), magnitude * Math.sin(phase * Math.PI / 180)];
    }));
    expect(values[0]).toEqual(values[1]);
    expect(Math.abs(values[0][0])).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(values[0][1] + 1)).toBeLessThanOrEqual(1e-8);
  });
});
