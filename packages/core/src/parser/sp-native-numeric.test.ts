import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Original project-authored MIT test deck. ngspice-47 reference: https://github.com/ngspice/ngspice/tree/ngspice-47
const deck = (sweep: string) => `SP native numeric
V1 in 0 dc 0 ac 1 portnum 1 z0 100
R1 in x 100
C1 x 0 1n
R2 x out 10
V2 out 0 dc 0 ac 0 portnum 2 z0 50
.sp ${sweep}
.end`;

describe('.sp native numeric literals', () => {
  it.each(['lin', 'dec', 'oct'])('parses native literals for %s', variation => {
    expect(parse(deck(`${variation} 2.5e0 1k5 2k5 0`)).compile().analyses[0]).toMatchObject({
      type: 'sp', variation, points: 3, startFreq: 1000, stopFreq: 2000, noise: false,
    });
  });

  it('simulates embedded-scale and explicit-equivalent sweeps identically', async () => {
    const native = (await simulate(deck('lin 3e0 1k5 2k5'))).sParameters!;
    const explicit = (await simulate(deck('lin 3 1000 2000'))).sParameters!;
    expect([...native.frequencies]).toEqual([1000, 1500, 2000]);
    for (const name of ['S_1_1', 'S_1_2', 'S_2_1', 'S_2_2']) {
      expect(native.vector(name)).toEqual(explicit.vector(name));
    }
  });
});
