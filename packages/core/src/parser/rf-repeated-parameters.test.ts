import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored test decks, MIT license. Reference: ngspice-47, identical netlists.
describe('repeated RF voltage-port parameters', () => {
  it('uses the final z0 in a public parsed operating point', async () => {
    const deck = `RF repeated z0
V1 in 0 DC 1 portnum=1 z0=25 z0=50
R1 in 0 50
.op
.end`;
    expect(parse(deck)).toBeDefined();
    const result = await simulate(deck);
    expect(result.dc!.voltage('in')).toBeCloseTo(0.5, 10);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.01, 10);
  });
});
