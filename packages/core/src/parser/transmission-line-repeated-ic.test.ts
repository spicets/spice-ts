// SPDX-License-Identifier: MIT
// Self-authored deck. Native oracle: ngspice-47, ngspice -b -r out.raw deck.cir.
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (ic: string) => `Repeated IC
R1 a 0 50
T1 a 0 b 0 Z0=50 TD=1n ${ic}
R2 b 0 50
.tran 20p 2n 0 20p UIC
.end
`;

describe('repeated transmission-line IC', () => {
  it('uses the final vector for public parse and transient', async () => {
    const repeated = deck('IC=0,0,0,0 IC=1,0,2,0');
    const final = deck('IC=1,0,2,0');
    expect(parse(repeated).compile().devices.find(device => device.name === 'T1'))
      .toMatchObject({ initialConditions: [1, 0, 2, 0] });
    const actual = (await simulate(repeated)).transient!;
    const expected = (await simulate(final)).transient!;
    expect(actual.time).toEqual(expected.time);
    expect(actual.voltage('a')).toEqual(expected.voltage('a'));
    expect(actual.voltage('b')).toEqual(expected.voltage('b'));
    expect(actual.voltage('a')[0]).toBeCloseTo(1, 9);
    expect(actual.voltage('b')[0]).toBeCloseTo(0.5, 9);
  });
});
