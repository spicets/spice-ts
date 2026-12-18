import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (ic: string) => `MOS IC
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM L=1u W=10u ${ic}
.model NM NMOS(LEVEL=1 VTO=.7 KP=100u)
.op
.end`;

describe('MOS bare IC', () => {
  it('matches assigned IC and ngspice in public OP', async () => {
    const bare = (await simulate(deck('IC 1 2 0'))).dc!.current('Vd');
    const assigned = (await simulate(deck('IC=1,2,0'))).dc!.current('Vd');
    expect(Math.abs(bare - assigned)).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(assigned));
    expect(Math.abs(bare - -8.0000000100999974e-4)).toBeLessThanOrEqual(1e-12 + 1e-6 * 8.0000000100999974e-4);
  });
});
