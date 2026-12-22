import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import type { CurrentSource } from '../devices/current-source.js';
import { simulate } from '../simulate.js';
import { extractRFPort, extractSourceMultiplier } from './waveform-parser.js';
import { parseNumber } from './tokenizer.js';

// Self-authored test decks, MIT. Oracle: ngspice-47, https://ngspice.sourceforge.io/.
// Run `ngspice -b <deck.cir>` without compatibility flags; see source-metadata-numeric/README.md.
const fixture = (name: string) => readFileSync(new URL(`./source-metadata-numeric/${name}.cir`, import.meta.url), 'utf8');
const opDeck = (m: string) => fixture(m === 'm=2k2' ? 'op' : 'op-separated');

describe('native source metadata numbers (#2806)', () => {
  it.each(['m=2k2', 'm 2k2'])('reads %s with native semantics and matches OP', async m => {
    expect(extractSourceMultiplier(['I1', 'x', '0', 'DC', '1m', ...m.split(' ')], 3).multiplier).toBe(2000);
    const deck = opDeck(m);
    const source = parse(deck).compile().devices.find(device => device.name === 'I1') as CurrentSource;
    expect(source.multiplier).toBe(2000);
    expect(source.waveform).toEqual({ type: 'dc', value: 0.001 });
    const result = await simulate(deck);
    expect(result.dc!.voltage('x')).toBeCloseTo(-2, 9);
    expect(-result.dc!.voltage('x')).toBeCloseTo(2, 9); // Rx=1, KCL gives I1 current.
  });

  it('parses RF metadata using native literals', () => {
    expect(extractRFPort(['V1', 'x', '0', 'AC', '1', 'portnum=1', 'z0=2k2', 'freq=1k5', 'pwr=2m5', 'phase=3k3'], 3).port)
      .toEqual({ number: 1, z0: 2000, power: { frequency: 1000, watts: 0.002 } });
    expect(extractRFPort(['V1', 'x', '0', 'portnum', '1', 'z0', '2k2', 'freq', '1k5', 'pwr', '2m5', 'phase', '3k3'], 3).port)
      .toEqual({ number: 1, z0: 2000, power: { frequency: 1000, watts: 0.002 } });
    expect(parseNumber('2k2')).toBe(2200);
  });

  it('matches the identical native AC port deck', async () => {
    const result = await simulate(fixture('rf'));
    const voltage = result.ac!.voltage('x')[0];
    expect(voltage.magnitude).toBeCloseTo(0.5, 9);
    expect(voltage.phase).toBeCloseTo(0, 9);
  });

  it('retains validation and leaves unknown tokens untouched', async () => {
    expect(extractRFPort(['V1', 'x', '0', 'portnum=1.5', 'z0=2k2'], 3).port).toEqual({ number: 2, z0: 2000 });
    expect(() => extractRFPort(['V1', 'x', '0', 'portnum=1', 'phase=not-a-number'], 3)).toThrow();
    await expect(simulate('voltage m\nV1 x 0 DC 1 m=2k2\nR1 x 0 1\n.op\n.end')).rejects.toThrow(/Unsupported voltage source parameter 'm'/);
    expect(extractSourceMultiplier(['I1', 'x', '0', 'DC', '1m', 'm=2k2', 'unknown=1'], 3).tokens)
      .toEqual(['I1', 'x', '0', 'DC', '1m', 'unknown=1']);
  });
});
