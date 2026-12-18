// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, compared with ngspice-47 on the identical input.
describe('repeated LTRA numeric model parameters', () => {
  it('uses the final R assignment for the public parse and operating point', async () => {
    const text = `LTRA repeated R
V1 in 0 1
O1 in 0 out 0 lm
RL out 0 50
.model lm LTRA R=1 R=2 L=1u C=100p LEN=1
.op
.end
`;
    const result = await simulate(parse(text));
    expect(result.dc!.voltage('out')).toBeCloseTo(50 / 52, 10);
  });
});
