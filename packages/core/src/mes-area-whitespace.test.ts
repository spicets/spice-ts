import { expect, it } from 'vitest';
import { simulate } from './simulate.js';

it('honors whitespace-separated MES AREA in public operating point simulation', async () => {
  const deck = (area: string) => `MES area
Vd d 0 1
Vg g 0 -0.5
Z1 d g 0 NZ ${area}
.model NZ NMF(LEVEL=1 VTO=-2 BETA=1m)
.op
.end`;
  const assigned = (await simulate(deck('area=2'))).dc!.current('Vd');
  const spaced = (await simulate(deck('area 2'))).dc!.current('Vd');
  expect(Math.abs(spaced - assigned)).toBeLessThanOrEqual(1e-12 * Math.abs(assigned) + 1e-12);
});
