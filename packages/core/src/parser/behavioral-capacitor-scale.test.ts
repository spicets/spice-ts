import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47 inpcom.c:6910-6995 ignores SCALE
// while lowering behavioral C=, unlike the ordinary capacitor SCALE field.
const deck = (scale: string) => `Behavioral capacitor SCALE
V1 a 0 PWL(0 0 1m 1)
C1 a 0 C={1u*(1+v(a))} ${scale}
.tran 10u 100u
.end`;

describe('ngspice-47 behavioral capacitor ignored SCALE', () => {
  it('accepts scale=2 without multiplying the capacitance', async () => {
    const tran = (await simulate(deck('scale=2'))).transient!;
    const current = tran.current('V1');
    let checked = 0;
    for (let i = 0; i < tran.time.length; i++) {
      const t = tran.time[i];
      if (t < 20e-6 || t > 90e-6) continue;
      expect(Math.abs(current[i] - (-1e-3 * (1 + 1000 * t)))).toBeLessThan(1e-12 + 1e-6 * Math.abs(current[i]));
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });
});
