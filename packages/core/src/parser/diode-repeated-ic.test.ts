// SPDX-License-Identifier: MIT
// Self-authored circuit, identical to the ngspice-47 reference deck.
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (fields: string) => `diode repeated IC
V1 in 0 0.1
R1 in out 1k
D1 out 0 DM ${fields}
.model DM D(IS=1e-14 N=1)
.op
.end
`;

it('accepts repeated IC assignments through the public OP API', async () => {
  const result = await simulate(deck('IC=0.1 IC=0.2'));
  expect(result.dc!.voltage('out')).toBeCloseTo(0.1, 8);
});
