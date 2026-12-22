import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (value: string) => `options temp native numeric
V1 in 0 1
R1 in 0 1k tc1=0.001
R2 t 0 {1000+temper}
.options temp=${value}
.op
.end
`;

describe('.options TEMP native numeric literals (#2818)', () => {
  it('uses the native scale prefix for circuit temperature and TEMPER', async () => {
    const circuit = parse(deck('1k5'));
    expect(circuit.temperature).toBe(1000);
    expect(circuit.toNetlist()).toMatch(/R2 t 0 2000/i);
    const actual = (await simulate(deck('1k5'))).dc!.current('V1');
    const explicit = (await simulate(deck('1000'))).dc!.current('V1');
    expect(actual).toBe(explicit);
    expect(Math.abs((actual - -5.06842e-4) / -5.06842e-4)).toBeLessThanOrEqual(1e-6);
  });

  it.each([
    ['+1k5', 1000], ['-2m5', -0.002], ['1e2k', 100], ['1meg5', 1e6],
    ['+2.5e1', 25], ['1meg', 1e6], ['1k', 1000],
    ['{250+750}', 1000],
  ])('parses TEMP=%s as %s', (value, expected) => {
    const circuit = parse(deck(value));
    expect(circuit.temperature).toBe(expected);
  });

  it('resolves brace temperature before substituting TEMPER', () => {
    expect(parse(deck('{250+750}')).toNetlist()).toMatch(/R2 t 0 2000/i);
  });

  it('uses the last option and gives .temp precedence', () => {
    expect(parse(deck('1k5').replace('\n.op\n', '\n.options temp=25\n.op\n')).temperature).toBe(25);
    expect(parse(deck('25').replace('\n.op\n', '\n.options temp=1k5\n.op\n')).temperature).toBe(1000);
    expect(parse(deck('1k5').replace('\n.op\n', '\n.temp 77\n.op\n')).temperature).toBe(77);
    expect(parse(deck('1k5').replace('\n.op\n', '\n.temp 77k\n.op\n')).temperature).toBe(27);
  });

  it.each(['abc', '-300', '-1k5'])('retains line-aware errors for %s', value => {
    expect(() => parse(deck(value))).toThrow(/line 5/i);
  });

  it('matches ngspice-47 on the identical fixture', async () => {
    const fixture = readFileSync(new URL('./options-temp-native-numeric-fixtures/oracle.cir', import.meta.url), 'utf8');
    const current = (await simulate(fixture)).dc!.current('V1');
    const explicit = (await simulate(fixture.replace('temp=1k5', 'temp=1000'))).dc!.current('V1');
    expect(current).toBe(explicit);
    expect(Math.abs((current - -5.06842e-4) / -5.06842e-4)).toBeLessThanOrEqual(1e-6);
  });
});
