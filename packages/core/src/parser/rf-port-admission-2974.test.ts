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
});
