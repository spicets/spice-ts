// SPDX-License-Identifier: MIT
// Self-authored ngspice-47 deck from issue #2934.
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

it('simulates a native lossless line with repeated delay assignments', async () => {
  const deck = `Self-authored MIT repeated TD lossless line probe
V1 in 0 PULSE(0 1 0 1n 1n 100n 200n)
T1 in 0 out 0 Z0=50 TD=1n TD=5n
R1 out 0 50
.tran 1n 20n
.control
run
print v(out)
quit
.endc
.end`;
  const result = await simulate(deck);
  expect(result.transient!.voltage('out').at(-1)).toBeCloseTo(1, 8);
});
