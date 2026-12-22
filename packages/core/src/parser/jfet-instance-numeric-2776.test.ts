import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { parseJFETInstance } from './jfet-parser.js';
import { parseNumber } from './tokenizer.js';

const deck = (m: string, analysis = '.op') => `JFET numeric instance
Vd d 0 1
Vg g 0 -0.5
J1 d g 0 jm M=${m}
.model jm NJF(VTO=-2 BETA=2.5m)
${analysis}
.end`;

describe('JFET instance numeric parsing (#2776)', () => {
  it('public parse resolves embedded scale as ngspice INPevaluate', () => {
    expect(parse(deck('1k5')).toNetlist()).toMatch(/M=1000\b/i);
  });

  it.each([
    ['2k5', { AREA: 2000 }], ['AREA=2k5', { AREA: 2000 }], ['AREA=+2.5e1', { AREA: 25 }],
    ['M=1meg5', { M: 1e6 }], ['M=1mil5', { M: 25.4 * 1e-6 }],
    ['M=+2.5e1', { M: 25 }], ['M=1e2k', { M: 1e5 }], ['M=1d2', { M: 100 }],
    ['TEMP=-2m5', { TEMP: -0.002 }], ['TEMP=+2.5e1', { TEMP: 25 }],
    ['DTEMP=+2k5', { DTEMP: 2000 }], ['DTEMP=-2.5e1', { DTEMP: -25 }],
  ] as const)('reads native numeric prefix in %s', (card, expected) => {
    const instance = parseJFETInstance(['J1', 'd', 'g', '0', '1k5', card], 2);
    expect(instance.modelName).toBe('1k5');
    expect(instance.params).toEqual(expected);
  });

  it('reads both IC values without RKM conversion', () => {
    expect(parseJFETInstance(['J1', 'd', 'g', '0', 'jm', 'IC=1k5', '-2m5'], 2).params)
      .toEqual({ ICVDS: 1000, ICVGS: -0.002 });
    expect(parseJFETInstance(['J1', 'd', 'g', '0', 'jm', 'IC=+2.5e1', '-2.5e1'], 2).params)
      .toEqual({ ICVDS: 25, ICVGS: -25 });
  });

  it.each(['M=1e999', 'AREA=1e999', 'TEMP=1e999', 'DTEMP=1e999', 'IC=1e999 0', 'IC=0 1e999', 'M=0', 'AREA=-1', 'M=oops'])(
    'rejects invalid %s as structured parse error', card => {
      expect(() => parse(deck('1').replace('M=1\n', `${card}\n`))).toThrow(ParseError);
    },
  );

  it('accepts repeated M with the last value', () => {
    expect(parse(deck('1 M=2')).toNetlist()).toMatch(/M=2\b/i);
  });

  it('does not alter generic resistor RKM parsing', () => {
    expect(parseNumber('1k5')).toBe(1500);
    expect(parse('RKM\nR1 x 0 1k5\n.end').toNetlist()).toMatch(/R1 x 0 1500/i);
  });

  it('matches ngspice DC at the forced-bias sweep points', async () => {
    const embedded = (await simulate(deck('1k5', '.dc Vd 0.5 1 0.5'))).dcSweep!.current('Vd');
    const plain = (await simulate(deck('1k', '.dc Vd 0.5 1 0.5'))).dcSweep!.current('Vd');
    const native = [-3.12500000101000, -5.00000000151000];
    expect(embedded.length).toBe(native.length);
    for (let i = 0; i < native.length; i++) {
      expect(Math.abs((embedded[i] - native[i]) / native[i])).toBeLessThanOrEqual(1e-5);
      expect(embedded[i]).toBe(plain[i]);
    }
  });

  it('public OP agrees with ngspice and 1k rather than 1500', async () => {
    const embedded = (await simulate(deck('1k5'))).dc!.current('Vd');
    const scaled = (await simulate(deck('1k'))).dc!.current('Vd');
    const rkm = (await simulate(deck('1500'))).dc!.current('Vd');
    expect(Math.abs((embedded - -5) / -5)).toBeLessThanOrEqual(1e-5);
    expect(embedded).toBe(scaled);
    expect(Math.abs((rkm - -7.5) / -7.5)).toBeLessThanOrEqual(1e-5);
  });
});
