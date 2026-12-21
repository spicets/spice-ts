import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT fixture. Native reference: ngspice -b src/parser/fixtures/rf-port-2974.cir.
const fractionalDeck = readFileSync(new URL('./fixtures/rf-port-2974.cir', import.meta.url), 'utf8');

async function expectVoltage(deck: string, expected: number): Promise<void> {
  const result = await simulate(deck);
  expect(Math.abs(result.dc!.voltage('a') - expected)).toBeLessThanOrEqual(1e-10 + 1e-6 * Math.abs(expected));
}

describe('RF port integer admission (#2974)', () => {
  it('accepts a fractional port number and matches ngspice operating point', async () => {
    await expectVoltage(fractionalDeck, 0.5);
  });

  it('preserves integer port behavior', async () => {
    await expectVoltage(fractionalDeck.replace('PORTNUM=1.4', 'PORTNUM=1'), 0.5);
  });

  it('preserves ordinary voltage sources with no port parameters', async () => {
    await expectVoltage(fractionalDeck.replace(' PORTNUM=1.4 Z0=50', ''), 1);
  });

  it.each([['0.4', 1], ['0.5', 0.5], ['1.49', 0.5], ['1.4e0', 0.5], ['1400m', 0.5],
    ['-0.4', 1], ['-0.5', 1], ['-1.4', 1], ['-1.5', 1]])('matches measured OP for %s', async (value, expected) => {
    await expectVoltage(fractionalDeck.replace('1.4', value), expected);
  });

  it.each(['1.5', '1.6'])('rejects port %s without port 1', async value => {
    await expect(simulate(fractionalDeck.replace('1.4', value))).rejects.toThrow(/port numbers 1\.\.1/);
  });

  it('accepts 1.6 as the second port', async () => {
    const deck = `RF port probe
V1 a 0 DC 1 PORTNUM=1 Z0=50
R1 a 0 50
V2 b 0 DC 2 PORTNUM=1.6 Z0=50
R2 b 0 50
.op
.end
`;
    const result = await simulate(deck);
    expect(Math.abs(result.dc!.voltage('a') - 0.5)).toBeLessThanOrEqual(1e-10 + 1e-6 * 0.5);
    expect(Math.abs(result.dc!.voltage('b') - 1)).toBeLessThanOrEqual(1e-10 + 1e-6);
  });

  it.each(['nan', 'inf', 'foo', '1e999'])('rejects invalid port number %s', async value => {
    await expect(simulate(fractionalDeck.replace('1.4', value))).rejects.toThrow();
  });
});
