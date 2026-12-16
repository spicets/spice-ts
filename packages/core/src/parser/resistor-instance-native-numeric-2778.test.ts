import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { parseResistorElement, UnsupportedResistorParameterError } from './resistor-parser.js';
import { parseNumber } from './tokenizer.js';

const deck = (m: string) => `Resistor instance numeric
V1 n 0 1
R1 n 0 1k M=${m}
.op
.end`;

describe('resistor native instance numeric values (#2778)', () => {
  it('public parse uses the native scale rather than RKM for M', () => {
    expect(parse(deck('1k5')).toNetlist()).toMatch(/M=1000\b/i);
  });

  it.each([
    ['M=1e2k', 'M', 100000], ['M=+2.5e1', 'M', 25], ['M=1meg5', 'M', 1e6],
    ['TEMP=-2m5', 'TEMP', -0.002], ['DTEMP=+2k5', 'DTEMP', 2000],
    ['L=1k5', 'L', 1000], ['W=1e2k', 'W', 100000], ['TC1=-2m5', 'TC1', -0.002],
    ['SCALE=1k5', 'SCALE', 1000], ['AC=1k5', 'AC', 1000],
    ['R=1k5', 'value', 1000], ['RESISTANCE=1k5', 'value', 1000],
    ['NOISY=1k5', 'NOISY', 1000],
  ] as const)('reads assigned %s using native numeric prefix', (field, key, expected) => {
    const result = parseResistorElement(['R1', 'n', '0', '1k', field], 2, '', () => {})!;
    expect(key === 'value' ? result.value : result.params[key]).toBe(expected);
  });

  it('keeps positional RKM and model names, and rejects unsupported fields', () => {
    expect(parseNumber('1k5')).toBe(1500);
    expect(parse('RKM\nR1 x 0 1k5\n.end').toNetlist()).toMatch(/R1 x 0 1500/i);
    const result = parseResistorElement(['R1', 'n', '0', '1k', 'rmodel', 'M=1k5'], 2, '', () => {})!;
    expect(result.modelName).toBe('rmodel');
    expect(() => parse('bad\nR1 n 0 1k FOO=2\n.end')).toThrow(UnsupportedResistorParameterError);
  });

  it('converts the second TC coefficient like its rewritten TC2 assignment', () => {
    const result = parseResistorElement(['R1', 'n', '0', '1k', 'TC=1m5', '2u5'], 2, '', () => {})!;
    expect(result.params).toMatchObject({ TC1: 0.001, TC2: 0.000002 });
  });

  it.each(['R', 'RESISTANCE'])('clamps assigned %s=0k5 to native minimum in OP', async key => {
    const result = await simulate(`zero assigned\nV1 n 0 1\nR1 n 0 ${key}=0k5\n.op\n.end`);
    expect(Math.abs(result.dc!.current('V1') / -1e12 - 1)).toBeLessThan(1e-10);
  });

  it.each(['NOISY', 'NOISE'])('disables resistor noise for %s=1e-4k', async key => {
    const result = await simulate(`fractional noise\nI1 0 out DC 10m AC 1\nR1 out 0 100 ${key}=1e-4k\n.noise v(out) I1 dec 1 1k 100k\n.end`);
    expect([...result.noise!.outputNoiseDensity]).toEqual([0, 0, 0]);
  });

  it.each([
    ['NOISY=0.9', 1], ['NOISE=-0.9', -1], ['NOISY=0.5', 1], ['NOISE=-0.5', 0],
  ] as const)('rounds native integer field %s', (field, expected) => {
    const result = parseResistorElement(['R1', 'n', '0', '100', field], 2, '', () => {})!;
    expect(result.params.NOISY).toBe(expected);
  });

  it('public OP matches ngspice and M=1k, not M=1500', async () => {
    const embedded = (await simulate(deck('1k5'))).dc!.current('V1');
    const plain = (await simulate(deck('1k'))).dc!.current('V1');
    const rkm = (await simulate(deck('1500'))).dc!.current('V1');
    expect(Math.abs((embedded - -1) / -1)).toBeLessThanOrEqual(1e-5);
    expect(embedded).toBe(plain);
    expect(Math.abs((rkm - -1.5) / -1.5)).toBeLessThanOrEqual(1e-5);
  });
});
