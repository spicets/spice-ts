// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const deck = (fields: string) => `diode mixed pairs
Vd d 0 0.6
D1 d 0 DM ${fields}
.model DM D(IS=1e-14 N=1)
.op
.end
`;

describe('diode mixed keyword pairs', () => {
  it('simulates the native mixed-form regression deck', async () => {
    const result = await simulate(deck('AREA=2 M 3 TEMP 40'));
    const current = result.dc!.current('Vd');
    expect(Math.abs(current - -1.83405211368208e-3)).toBeLessThan(1e-5 * 1.83405211368208e-3 + 1e-10);
  });
});
