import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseZInstance } from './z-device-parser.js';
import { parse } from './index.js';
import { parseNumber } from './tokenizer.js';
import { ParseError } from '../errors.js';
import { simulate } from '../simulate.js';

const deck = readFileSync(new URL('./z-instance-native-numeric.cir', import.meta.url), 'utf8');

describe('Z instance native numeric values (#2807)', () => {
  it('uses the native scale for AREA=1k5', () => {
    expect(parseZInstance(['Z1', 'd', 'g', '0', 'zm', 'AREA=1k5'], 4, '').params.AREA).toBe(1000);
  });

  it.each([
    ['L=1u5', 'L', 1e-6], ['W=2u5', 'W', 2e-6],
    ['TS=+2e1m', 'TS', 0.02], ['TD=1k5', 'TD', 1000],
    ['TEMP=1k5', 'TEMP', 1000], ['DTEMP=-2m5', 'DTEMP', -0.002],
    ['AREA=1meg5', 'AREA', 1e6], ['AREA=1mil5', 'AREA', 25.4 * 1e-6],
    ['AREA=+2.5e1', 'AREA', 25], ['AREA=1k', 'AREA', 1000],
  ] as const)('reads native assignment %s', (field, key, expected) => {
    expect(parseZInstance(['Z1', 'd', 'g', '0', 'zm', field], 4, '').params[key]).toBe(expected);
  });

  it('retains the generic RKM API and brace-resolved values', async () => {
    expect(parseNumber('1k5')).toBe(1500);
    const braced = deck.replace('AREA=1k5', 'AREA={scale}').replace('.op', '.param scale=1000\n.op');
    expect((await simulate(braced)).dc!.current('Vd')).toBe((await simulate(deck)).dc!.current('Vd'));
  });

  it('retains invalid and unsupported field errors', async () => {
    expect(() => parse(deck.replace('AREA=1k5', 'AREA=bogus'))).toThrow(/Cannot parse number/);
    expect(() => parse(deck.replace('AREA=1k5', 'FOO=2'))).toThrow(ParseError);
    await expect(simulate(deck.replace('AREA=1k5', 'L=1u'))).rejects
      .toThrow("Unsupported NMF level-1 instance parameter: 'L'");
  });

  it('simulates the identical MES operating point deck', async () => {
    const result = await simulate(deck);
    const native = -1.49425287357472;
    expect(Math.abs(result.dc!.current('Vd') - native)).toBeLessThanOrEqual(5e-4 * Math.abs(native) + 1e-12);
  });
});
