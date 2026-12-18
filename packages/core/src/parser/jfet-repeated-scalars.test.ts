import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

it('uses the last JFET AREA assignment in a public operating point', async () => {
  const deck = `JFET repeated area
Vd d 0 1
Vg g 0 0
J1 d g 0 JM AREA=2 AREA=3
.model JM NJF(VTO=-2 BETA=1m)
.op
.end
`;
  const current = (await simulate(deck)).dc!.current('Vd');
  expect(Math.abs(current - -0.009)).toBeLessThanOrEqual(9e-12);
});
