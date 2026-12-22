import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Original project-authored MIT test deck. ngspice-47 reference: https://github.com/ngspice/ngspice/tree/ngspice-47
// Oracle command: ngspice -b <deck> with a control block containing `set numdgt=16`,
// `run`, and `print frequency s_1_1 s_1_2 s_2_1 s_2_2`.
// dot_sp and INPgetValue: src/spicelib/parser/inp2dot.c and inpgval.c at that tag.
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

  it.each(['3', '3e0', '0.003k', '2.5'])('rounds point count %s to three', count => {
    expect(parse(deck(`lin ${count} 1 2`)).compile().analyses[0]).toMatchObject({ points: 3 });
  });

  it.each([['0', false], ['0.49', false], ['0.5', true], ['1e0', true], ['1.5', false]])(
    'rounds donoise %s to existing flag %s', (value, noise) => {
      expect(parse(deck(`lin 3 1 2 ${value}`)).compile().analyses[0]).toMatchObject({ noise });
    },
  );

  it.each(['lin bad 1 2', 'lin 1e999 1 2', 'lin 3 bad 2', 'lin 3 1 1e999',
    'lin 3 1 2 bad', 'lin 3 1 2 1e999', 'lin 0 1 2', 'dec 2 0 2', 'lin 3 2 1',
  ])('rejects invalid sweep %s with location', sweep => {
    expect(() => parse(deck(sweep))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 7, context: `.sp ${sweep}` }));
  });

  it.each([
    ['dec', '100k5', [1000, 2154.4346900318837, 4641.588833612779, 10000, 21544.346900318844, 46415.888336127806, 100000]],
    ['oct', '4k5', [1000, 1259.9210498948732, 1587.4010519681997, 2000, 2519.8420997897465, 3174.8021039363994, 4000]],
  ] as const)('matches ngspice %s rounded grid', async (mode, stop, expected) => {
    const actual = (await simulate(deck(`${mode} 2.5e0 1k5 ${stop} 0`))).sParameters!;
    expect(actual.frequencies).toHaveLength(expected.length);
    expected.forEach((value, index) => expect(actual.frequencies[index]).toBeCloseTo(value, 7));
  });

  it('simulates embedded-scale and explicit-equivalent sweeps identically', async () => {
    const native = (await simulate(deck('lin 3e0 1k5 2k5'))).sParameters!;
    const explicit = (await simulate(deck('lin 3 1000 2000'))).sParameters!;
    expect([...native.frequencies]).toEqual([1000, 1500, 2000]);
    const oracle = {
      S_1_1: [[0.23076921136245443, -0.00006692149468532281], [0.23076918710398878, -0.0001003822314758002], [0.23076915314214538, -0.0001338429556036618]],
      S_1_2: [[0.54392824747821089, -0.0001577354756637709], [0.54392819030045891, -0.0002366031886239202], [0.54392811025162624, -0.0003154708717379977]],
      S_2_1: [[0.54392824747821078, -0.0001577354756637708], [0.54392819030045869, -0.0002366031886239201], [0.54392811025162602, -0.0003154708717379976]],
      S_2_2: [[0.6153845075691915, -0.0003717860815851267], [0.61538437279993763, -0.0005576790637544459], [0.61538418412302953, -0.0007435719755758991]],
    };
    const errors: number[] = [];
    for (const [name, expected] of Object.entries(oracle)) {
      const vector = native.vector(name);
      expect(vector).toEqual(explicit.vector(name));
      vector.forEach(({ real, imaginary }, index) => {
        const [refReal, refImaginary] = expected[index];
        const error = Math.hypot(real - refReal, imaginary - refImaginary);
        errors.push(error);
        expect(error).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.hypot(refReal, refImaginary));
      });
    }
    console.info('ngspice S error max/rms', Math.max(...errors), Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length));
  });
});
