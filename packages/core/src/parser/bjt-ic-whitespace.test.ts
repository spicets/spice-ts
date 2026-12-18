import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

it('accepts a whitespace IC vector after an assigned BJT parameter', async () => {
  const deck = `BJT IC whitespace
V1 d 0 1
V2 g 0 0.1
Q1 d g 0 QN AREA=1 IC 0.2,0.1
.model QN NPN(IS=1e-15 BF=100 CJE=1p CJC=1p)
.tran 1n 10n uic
.end`;
  const result = await simulate(deck);
  expect(result.transient!.time.length).toBeGreaterThan(1);
});
