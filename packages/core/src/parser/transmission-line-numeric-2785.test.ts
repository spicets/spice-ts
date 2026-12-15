import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Original MIT-licensed circuit, also run with ngspice-47; see #2785.
const deck = (z: string) => `T numeric oracle
Vin in 0 AC 1
T1 in 0 out 0 Z0=${z} TD=250n
R1 out 0 5k
.ac lin 1 1Meg 1Meg
.end`;

function closeComponent(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-5 : 1e-12);
}

describe('lossless T numeric fields (#2785)', () => {
  it('public parse uses the native scale prefix', () => {
    expect(parse(deck('5k5')).compile().devices.find(d => d.name === 'T1')).toMatchObject({ impedance: 5000 });
  });

  it('matches ngspice AC and 5k, not 5500', async () => {
    const vectors = await Promise.all(['5k5', '5k', '5500'].map(async z => {
      const ac = (await simulate(deck(z))).ac!;
      return [ac.current('Vin')[0], ac.voltage('out')[0]].map(({ magnitude, phase }) => [
        magnitude * Math.cos(phase * Math.PI / 180), magnitude * Math.sin(phase * Math.PI / 180),
      ]);
    }));
    console.log('T numeric AC embedded, plain, RKM:', JSON.stringify(vectors));
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) closeComponent(vectors[0][i][j], vectors[1][i][j]);
    closeComponent(vectors[0][0][0], -2e-4);
    closeComponent(vectors[0][0][1], 0);
    closeComponent(vectors[0][1][0], 0);
    closeComponent(vectors[0][1][1], -1);
    expect(Math.abs(vectors[0][0][0] - vectors[2][0][0])).toBeGreaterThan(1e-5);
  });

  it('matches ngspice when trailing letters would manufacture a mil suffix', async () => {
    const netlist = deck('5m5il').replace('R1 out 0 5k', 'R1 out 0 0.005');
    expect(parse(netlist).compile().devices.find(d => d.name === 'T1')).toMatchObject({ impedance: 0.005 });
    const ac = (await simulate(netlist)).ac!;
    const components = [ac.current('Vin')[0], ac.voltage('out')[0]].map(({ magnitude, phase }) => [
      magnitude * Math.cos(phase * Math.PI / 180), magnitude * Math.sin(phase * Math.PI / 180),
    ]);
    closeComponent(components[0][0], -200);
    closeComponent(components[0][1], 0);
    closeComponent(components[1][0], 0);
    closeComponent(components[1][1], -1);
  });

  it('reads delay, electrical length, tolerances and IC using native numeric prefixes', () => {
    const line = (fields: string) => parse(`T fields\nT1 in 0 out 0 Z0=5k5 ${fields}\n.end`).compile().devices[0];
    expect(line('TD=2n5 REL=1m5 ABS=2u5 IC=1k5,-2m5')).toMatchObject({
      impedance: 5000, delay: 2e-9, relativeTolerance: 0.001, absoluteTolerance: 0.000002,
      initialConditions: [1000, -0.002, 0, 0],
    });
    expect(line('F=1meg5 NL=2m5')).toMatchObject({ delay: 0.002 / 1e6 });
  });
});
