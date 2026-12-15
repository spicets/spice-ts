import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parseDiodeInstanceParams, diodeModelIndex } from './diode-parser.js';
import { parseNumber } from './tokenizer.js';

const deck = (field: string) => `diode numeric
V1 x 0 0.6
D1 x 0 dm ${field}
.model dm D(IS=1e-14)
.op
.end`;

describe('diode instance numbers (#2772)', () => {
  it('uses native suffix semantics for named M in the public API', async () => {
    expect(() => parse(deck('M=1k5'))).not.toThrow();
    const actual = (await simulate(deck('M=1k5'))).dc!.current('V1');
    const expected = (await simulate(deck('M=1000'))).dc!.current('V1');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? 1e-5 * Math.abs(expected) : 1e-12);
  });

  it.each([
    ['M=1k5', [-1.71782526630031e-2, -1.18719628959307e-1, -8.20476364566954e-1]],
    ['AREA=2m2', [-3.43570553249062e-8, -2.37439857917415e-7, -1.64095337913261e-6]],
    ['M=1mil5', [-4.36877617626308e-10, -3.01607857555117e-9, -2.08407496599842e-8]],
    ['M=+2.2k7', [-3.77921558579468e-2, -2.61183183709756e-1, -1.80504800204652]],
  ] as const)('matches native OP and DC for %s', async (field, native) => {
    const op = (await simulate(deck(field))).dc!.current('V1');
    const dc = (await simulate(deck(field).replace('.op', '.dc V1 0.55 0.65 0.05'))).dcSweep!.current('V1');
    const compare = (actual: number, expected: number) =>
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? 1e-5 * Math.abs(expected) : 1e-12);
    compare(op, native[1]);
    expect(dc.length).toBe(native.length);
    native.forEach((value, i) => compare(dc[i], value));
  });

  it.each([
    ['AREA=2m2', 'AREA', 0.002], ['PJ=2m2', 'PJ', 0.002],
    ['M=1meg5', 'M', 1e6], ['M=1mil5', 'M', 25.4e-6],
    ['TEMP=2m2', 'TEMP', 0.002], ['DTEMP=-2m2', 'DTEMP', -0.002],
    ['IC=-2m2', 'IC', -0.002], ['M=1e3', 'M', 1000],
    ['M=1k', 'M', 1000], ['M=1.5', 'M', 1.5],
  ])('parses native %s', (field, key, expected) => {
    expect(parseDiodeInstanceParams(['D1', 'x', '0', 'dm', field as string], 4)[key as 'M']).toBeCloseTo(expected as number, 12);
    expect(() => parse(deck(field as string))).not.toThrow();
  });

  it.each(['M=-1k5', 'AREA=-2m2', 'PJ=-1', 'PJ=1e999', 'AREA=NaN', 'IC=1e999', '1e999', 'M=1k5!', 'W=1'])
  ('reports structured errors for %s', async field => {
    await expect(simulate(deck(field))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 3, context: `D1 x 0 dm ${field}`,
    });
  });

  it('preserves numeric-looking models, thermal disambiguation and global RKM', () => {
    expect(() => parse(deck('M=1k5').replaceAll('dm', '1N4148')).compile()).not.toThrow();
    expect(diodeModelIndex(['D1', 'x', '0', 'tj', '1N4148', 'thermal'])).toBe(4);
    expect(parseNumber('1k5')).toBe(1500);
  });
});
