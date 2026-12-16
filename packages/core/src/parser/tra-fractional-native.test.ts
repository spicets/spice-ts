import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT probe, compared with ngspice-47; issue #2848.
// TRA dispatch: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inp2t.c
// Numeric evaluation: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inpeval.c
const deck = (z: string) => `T fractional native oracle
V1 in 0 AC 1
T1 in 0 out 0 Z0=${z} TD=250n
R1 out 0 5.5k
.ac lin 1 1Meg 1Meg
.print ac v(out)
.end
`;

describe('lossless T fractional native literals', () => {
  it.each([
    ['.55k5', 550], ['5.5e0k5', 5500], ['5.5k5ohm', 5500],
  ])('reads native %s as %s', (literal, impedance) => {
    expect(parse(deck(literal)).compile().devices.find(d => d.name === 'T1')).toMatchObject({ impedance });
  });

  it('reads fractional native delay and partial IC values', () => {
    const line = parse('T fields\nT1 in 0 out 0 ZO=5.5k5 TD=.25u5 IC=1.5k5,-.5m5\n.end').compile().devices[0];
    expect(line).toMatchObject({ impedance: 5500, delay: 0.25e-6, initialConditions: [1500, -0.0005, 0, 0] });
  });

  it('retains the line and element for malformed literals', () => {
    expect(() => parse(deck('5.5k5!'))).toThrow(/line 3[\s\S]*T1 in 0 out 0 Z0=5\.5k5!/i);
  });

  it('parses 5.5k5 as 5500 and matches the decimal AC result', async () => {
    expect(parse(deck('5.5k5')).compile().devices.find(d => d.name === 'T1')).toMatchObject({ impedance: 5500 });
    const values = await Promise.all(['5.5k5', '5500'].map(async z => {
      const { magnitude, phase } = (await simulate(deck(z))).ac!.voltage('out')[0];
      return [magnitude * Math.cos(phase * Math.PI / 180), magnitude * Math.sin(phase * Math.PI / 180)];
    }));
    console.log('fractional and decimal output [real, imaginary]:', JSON.stringify(values));
    expect(values[0]).toEqual(values[1]);
    expect(Math.abs(values[0][0])).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(values[0][1] + 1)).toBeLessThanOrEqual(1e-8);
  });
});
