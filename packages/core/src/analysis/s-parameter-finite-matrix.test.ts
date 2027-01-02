import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('finite S-parameter matrices', () => {
  it.each([1e100, 1e155, 1e200])('preserves finite results for an amplifier with gain %s', async gain => {
    const result = await simulate(`dependent amplifier
V1 in 0 dc 0 ac 1 portnum 1 z0 50
R1 in 0 50
E1 x 0 in 0 ${gain}
R2 x out 50
V2 out 0 dc 0 ac 0 portnum 2 z0 50
.sp lin 1 1e6 1e6 0
.end
`);
    const sp = result.sParameters!;
    for (const [name, expected] of [['S_1_1', 0], ['S_2_1', gain / 2], ['Z_2_1', 50 * gain], ['Y_2_1', -gain / 50]] as const) {
      const value = sp.vector(name)[0];
      expect(Number.isFinite(value.real)).toBe(true);
      expect(Number.isFinite(value.imaginary)).toBe(true);
      expect(Math.abs(value.real - expected)).toBeLessThanOrEqual(expected === 0 ? 1e-12 : Math.abs(expected) * 1e-12);
      expect(Math.abs(value.imaginary)).toBeLessThanOrEqual(expected === 0 ? 1e-12 : Math.abs(expected) * 1e-12);
    }
  });
});
