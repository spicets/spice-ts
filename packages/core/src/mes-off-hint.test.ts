import { expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

it('accepts a MES OFF initialization hint through the public API', async () => {
  const deck = `MES OFF initialization
Vd d 0 1
Vg g 0 0
Z1 d g 0 ZM OFF
.model ZM NMF(LEVEL=1 VTO=-2 BETA=1m)
.op
.end`;
  expect(() => parse(deck)).not.toThrow();
  const result = await simulate(deck);
  expect(Math.abs(result.dc!.current('Vd') - -2.407407408417407e-3)).toBeLessThanOrEqual(1e-6 * 2.407407408417407e-3 + 1e-12);
});
