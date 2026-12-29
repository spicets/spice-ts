import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

const deck = `altermod ordering
Vd d 0 5
Vg g 0 5
M1 d g 0 power
.model power vdmos (kp=1 VTO=1 VTH0=2 VTO=3)
.control
op
print @power[vto] i(vd)
altermod power vth0=4
op
print @power[vto] i(vd)
.endc
.end
`;

describe('altermod assignment precedence', () => {
  it('uses the last mutation of a VDMOS threshold alias', async () => {
    const result = await simulate(deck);
    expect(result.dc!.current('vd')).toBeCloseTo(-0.500005, 5);
  });
});
