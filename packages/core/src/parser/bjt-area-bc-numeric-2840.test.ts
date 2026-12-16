import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

// Self-authored MIT deck, using forced B-E and B-C biases.
// ngspice-47 source (BSD-3-Clause):
// https://github.com/imr/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjt.c
// https://github.com/imr/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/parser/inpeval.c
const deck = (param: string, type = 'NPN', sweep = false) => `BJT area numeric
VC c 0 ${type === 'NPN' ? 0.1 : -0.1}
VB b 0 ${type === 'NPN' ? 0.6 : -0.6}
Q1 c b 0 qm ${param}
.model qm ${type}(IS=1e-14 BF=100 ISE=1e-13 ISC=1e-13)
${sweep ? `.dc VB ${type === 'NPN' ? '0.55 0.65 0.05' : '-0.55 -0.65 -0.05'}` : '.op'}
.end`;

describe('BJT AREAB and AREAC numeric literals (#2840)', () => {
  it.each(['NPN', 'PNP'])('%s compares native literals in OP and DC', async type => {
    for (const key of ['AREAB', 'AREAC']) {
      for (const [literal, explicit] of [['1k5', '1000'], ['2m2', '0.002'], ['1e1', '10'], ['1.5', '1.5']]) {
        for (const sweep of [false, true]) {
          const run = async (value: string) => {
            const result = await simulate(deck(`${key}=${value}`, type, sweep));
            return sweep ? [result.dcSweep!.current('VB'), result.dcSweep!.current('VC')] : [[result.dc!.current('VB')], [result.dc!.current('VC')]];
          };
          const actual = await run(literal);
          const reference = await run(explicit);
          for (let branch = 0; branch < 2; branch++) {
            expect(actual[branch].length).toBe(reference[branch].length);
            reference[branch].forEach((value, i) => {
              expect(Math.abs(value)).toBeGreaterThan(1e-12);
              expect(Math.abs(actual[branch][i] - value)).toBeLessThanOrEqual(1e-12 + 1e-5 * Math.abs(value));
            });
          }
        }
      }
    }
  });

  it.each(['AREAB=1k5!', 'AREAC=NaN', 'AREAB=1e999', 'AREAC=1e999', 'AREAB=-1', 'AREAC=0'])('retains structured errors for %s', value => {
    try {
      parse(deck(value));
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 4, context: `Q1 c b 0 qm ${value}` });
    }
  });

  it('retains numeric-looking model names and default AREA', async () => {
    const named = deck('AREAB=1k5 AREAC=1k5').replaceAll('qm', '2N3904');
    expect(() => parse(named).compile()).not.toThrow();
    const implicit = await simulate(deck('AREAB=1k5 AREAC=1k5'));
    const explicit = await simulate(deck('AREA=1 AREAB=1000 AREAC=1000'));
    expect(implicit.dc!.current('VC')).toBe(explicit.dc!.current('VC'));
  });
});