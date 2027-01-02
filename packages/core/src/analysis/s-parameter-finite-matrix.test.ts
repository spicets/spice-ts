import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

describe('finite S-parameter matrices', () => {
  it('keeps a matched 50 ohm port unchanged', async () => {
    const result = await simulate(`matched ports
V1 in 0 dc 0 ac 1 portnum 1 z0 50
R1 in 0 50
V2 out 0 dc 0 ac 0 portnum 2 z0 50
R2 out 0 50
.sp lin 1 1e6 1e6 0
.end
`);
    for (const [name, expected] of [['S_1_1', 0], ['Z_1_1', 50], ['Y_1_1', 0.02]] as const) {
      const value = result.sParameters!.vector(name)[0];
      expect(Math.abs(value.real - expected)).toBeLessThan(1e-12);
      expect(Math.abs(value.imaginary)).toBeLessThan(1e-12);
    }
  });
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

  it('handles a large complex transfer', async () => {
    const result = await simulate(`complex dependent amplifier
V1 in 0 dc 0 ac 1 portnum 1 z0 50
R1 in 0 50
C1 in 0 ${1 / (2 * Math.PI * 1e6 * 50)}
E1 x 0 in 0 1e155
R2 x out 50
V2 out 0 dc 0 ac 0 portnum 2 z0 50
.sp lin 1 1e6 1e6 0
.end
`);
    const value = result.sParameters!.vector('S_2_1')[0];
    expect(Math.abs(value.real / 1e155 - 0.4)).toBeLessThan(1e-12);
    expect(Math.abs(value.imaginary / 1e155 + 0.2)).toBeLessThan(1e-12);
  });

  it('rejects a truly singular shorted port matrix', async () => {
    await expect(simulate(`shorted ports
V1 in 0 dc 0 ac 1 portnum 1 z0 1
V2 out 0 dc 0 ac 0 portnum 2 z0 1
R1 in 0 0
R2 out 0 0
.sp lin 1 1e6 1e6 0
.end
`)).rejects.toThrow(InvalidCircuitError);
  });
});
