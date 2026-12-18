import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, identical to the ngspice-47 reference.
const deck = `MOS geometry
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM L=1u W=10u NRD 2 NRS 3 AD 1p AS 2p PD 3u PS 4u
.model NM NMOS(LEVEL=1 VTO=0.5 KP=100u RSH=100)
.op
.end`;

describe('MOS geometry keyword pairs', () => {
  it('accepts native mixed geometry pairs in public simulation', async () => {
    const current = (await simulate(deck)).dc!.current('Vd');
    expect(Math.abs(current - -6.52018189872488e-4)).toBeLessThanOrEqual(1e-10 + 1e-5 * 6.52018189872488e-4);
  });
});
