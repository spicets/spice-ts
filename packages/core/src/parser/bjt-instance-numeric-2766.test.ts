import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

const deck = (param: string, type = 'NPN') => `BJT instance literal
VC c 0 ${type === 'NPN' ? 1 : -1}
VB b 0 ${type === 'NPN' ? 0.6 : -0.6}
Q1 c b 0 qm ${param}
.model qm ${type}(IS=1e-14 BF=100)
.op
.end`;

describe('BJT instance numeric literals (#2766)', () => {
  it.each(['NPN', 'PNP'])('%s M=1k5 uses ngspice suffix semantics, not RKM', async type => {
    expect(() => parse(deck('M=1k5', type))).not.toThrow();
    const actual = (await simulate(deck('M=1k5', type))).dc!.current('VC');
    const expected = (await simulate(deck('M=1000', type))).dc!.current('VC');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected)));
  });

  it.each(['NPN', 'PNP'])('%s compares named forms in OP and DC', async type => {
    const sign = type === 'NPN' ? 1 : -1;
    for (const [actualParam, reference] of [
      ['M=+1k5', 'M=1000'], ['AREA=+2m2', 'AREA=0.002'],
      ['AREA=2.2k7', 'AREA=2200'], ['M=1meg5', 'M=1e6'],
      ['M=1mil5', 'M=25.4e-6'], ['M=1u5', 'M=1e-6'],
      ['M=1e3', 'M=1000'], ['M=1k', 'M=1000'], ['1.5', 'AREA=1.5'],
    ]) {
      for (const sweep of [false, true]) {
        const analysis = sweep ? `.dc VB ${sign * 0.55} ${sign * 0.65} ${sign * 0.05}` : '.op';
        const run = async (param: string) => {
          const result = await simulate(deck(param, type).replace('.op', analysis));
          return sweep ? result.dcSweep!.current('VC') : [result.dc!.current('VC')];
        };
        const actual = await run(actualParam);
        const expected = await run(reference);
        expect(actual.length).toBe(expected.length);
        actual.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(Math.max(1e-12, 1e-5 * Math.abs(expected[i]))));
      }
    }
  });

  it.each(['M=-1k5', 'AREA=-2m2', 'M=1e999', 'AREA=NaN', 'M=1k5!'])('keeps structured errors for %s', value => {
    try {
      parse(deck(value));
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 4, context: `Q1 c b 0 qm ${value}` });
    }
  });

  it('retains a numeric-looking model name', () => {
    expect(() => parse(deck('M=1k5').replaceAll('qm', '2N3904')).compile()).not.toThrow();
  });
});
