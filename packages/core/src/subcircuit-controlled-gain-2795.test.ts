import { describe, expect, it } from 'vitest';
import { simulate } from './index.js';

// Self-authored MIT test deck. ngspice-47: v(out) = 1000000.
const deck = `controlled gain
V1 in 0 1000
X1 in out amp
.subckt amp a b
E1 b 0 a 0 1k5
Rload b 0 1k
.ends amp
.op
.end
`;

describe('native controlled-source gains inside subcircuits (#2795)', () => {
  it('uses the native literal instead of embedded RKM', async () => {
    const result = await simulate(deck);
    expect(Math.abs(result.dc!.voltage('out') - 1000000)).toBeLessThanOrEqual(1e-3);
  });
});
