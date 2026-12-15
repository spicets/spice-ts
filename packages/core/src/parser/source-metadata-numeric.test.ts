import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { extractRFPort, extractSourceMultiplier } from './waveform-parser.js';
import { parseNumber } from './tokenizer.js';

// Self-authored test decks, MIT. Oracle: ngspice-47, https://ngspice.sourceforge.io/.
// Run `ngspice -b <deck.cir>` without compatibility flags; see source-metadata-numeric.md.
const opDeck = (m: string) => `Source multiplier numeric oracle
I1 x 0 DC 1m ${m}
Rx x 0 1
.op
.print op v(x)
.end`;

describe('native source metadata numbers (#2806)', () => {
  it.each(['m=2k2', 'm 2k2'])('reads %s with native semantics and matches OP', async m => {
    expect(extractSourceMultiplier(['I1', 'x', '0', 'DC', '1m', ...m.split(' ')], 3).multiplier).toBe(2000);
    const result = await simulate(opDeck(m));
    expect(result.dc!.voltage('x')).toBeCloseTo(-2, 9);
  });

  it('parses RF metadata using native literals', () => {
    expect(extractRFPort(['V1', 'x', '0', 'AC', '1', 'portnum=1', 'z0=2k2', 'freq=1k5', 'pwr=2m5', 'phase=3k3'], 3).port)
      .toEqual({ number: 1, z0: 2000, power: { frequency: 1000, watts: 0.002 } });
    expect(parseNumber('2k2')).toBe(2200);
  });
});
