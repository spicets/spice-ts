import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { parse } from './index.js';
import { parseBJTInstance } from './bjt-parser.js';

// Self-authored MIT test deck. Oracle: ngspice-47, https://ngspice.sourceforge.io/.
// Run the same deck with .control / set numdgt=15 / op / print i(VC) / .endc.
const deck = (type: string, bias: number, field: string) => `BJT native exponent
VC c 0 ${type === 'NPN' ? 1 : -1}
VB b 0 ${type === 'NPN' ? bias : -bias}
Q1 c b 0 qm ${field}
.model qm ${type}(IS=1e-15 BF=100)
.op
.end`;

const oracles = [
  ['NPN', 0.55, 'AREA', -1.71784526128519e-2],
  ['NPN', 0.55, 'M', -1.71782671824480e-2],
  ['NPN', 0.6, 'AREA', -1.18719828887420e-1],
  ['NPN', 0.6, 'M', -1.18719642978700e-1],
  ['PNP', 0.55, 'AREA', 1.717845261185190e-2],
  ['PNP', 0.55, 'M', 1.717825718244797e-2],
  ['PNP', 0.6, 'AREA', 1.187198288864196e-1],
  ['PNP', 0.6, 'M', 1.187196329787002e-1],
] as const;

describe('BJT AREA and M exponent with scale (#2872)', () => {
  it.each(oracles)('%s bias %s %s matches native and numeric equivalent', async (type, bias, key, native) => {
    const actual = (await simulate(deck(type, bias, `${key}=1e1k`))).dc!.current('VC');
    const explicit = (await simulate(deck(type, bias, `${key}=10000`))).dc!.current('VC');
    expect(Math.abs(actual - native)).toBeLessThanOrEqual(1e-12 + 1e-5 * Math.abs(native));
    expect(actual).toBe(explicit);
  });

  it.each([
    ['AREA', -1.18719828887420e-1],
    ['M', -1.18719642978700e-1],
  ] as const)('accepts native D exponent plus scale for %s', async (key, native) => {
    const actual = (await simulate(deck('NPN', 0.6, `${key}=1d1k`))).dc!.current('VC');
    const explicit = (await simulate(deck('NPN', 0.6, `${key}=10000`))).dc!.current('VC');
    expect(Math.abs(actual - native)).toBeLessThanOrEqual(1e-12 + 1e-5 * Math.abs(native));
    expect(actual).toBe(explicit);
  });

  it('does not interpret positional D exponent as area', () => {
    expect(parseBJTInstance(['Q1', 'c', 'b', '0', 'qm', '1d1k'], 4))
      .toMatchObject({ substrate: 'qm', modelName: '1d1k' });
  });

  it.each(['AREA=1e1k!', 'M=NaN', 'AREA=1e999k', 'M=1e999k', 'AREA=-1e1k', 'M=0e1k'])('reports structured errors for %s', field => {
    try {
      parse(deck('NPN', 0.6, field));
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 4, context: `Q1 c b 0 qm ${field}` });
    }
  });

  it('preserves model disambiguation, positional area, TEMP and IC', () => {
    expect(parseBJTInstance(['Q1', 'c', 'b', '0', '2N3904', '2', 'M=1e1k', 'TEMP=30', 'IC=0.5,1'], 4))
      .toMatchObject({ modelName: '2N3904', params: { AREA: 2, M: 10000, TEMP: 30, ICVBE: 0.5, ICVCE: 1 } });
    expect(parseBJTInstance(['Q1', 'c', 'b', '0', '0', '2', 'AREA=1e1k'], 4))
      .toMatchObject({ modelName: '2', substrate: '0', params: { AREA: 10000 } });
    expect(parseBJTInstance(['Q1', 'c', 'b', '0', 'qm', '1e1k'], 4))
      .toMatchObject({ modelName: 'qm', params: { AREA: 10000 } });
  });
});
