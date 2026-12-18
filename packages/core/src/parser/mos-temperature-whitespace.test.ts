import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (param: string) => `MOS temperature
Vd d 0 1
Vg g 0 2
M1 d g 0 0 NM w=20u l=2u ${param}
.model NM NMOS(LEVEL=1 VTO=0.7 KP=100u)
.op
.end`;

it('accepts a whitespace-separated MOS temperature in public simulation', async () => {
  const actual = (await simulate(deck('temp 75'))).dc!.current('Vd');
  expect(Math.abs(actual - -6.7870860236285326e-4)).toBeLessThanOrEqual(1e-6 * 6.7870860236285326e-4 + 1e-12);
});
