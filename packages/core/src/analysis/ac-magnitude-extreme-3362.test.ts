import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('AC magnitude at extreme finite scales', () => {
  it.each([
    [1e200, 0], [1e-200, 0], [1e200, 45], [1e-200, 45],
    [1e-160, 45], [2, 45], [2, 0],
  ])('preserves voltage and source current at amplitude %s and phase %s', async (amplitude, phase) => {
    const result = await simulate(`
      V1 out 0 AC ${amplitude} ${phase}
      R1 out 0 1
      .ac lin 1 1 1
      .end
    `);
    const voltage = result.ac!.voltage('out')[0];
    const current = result.ac!.current('V1')[0];
    for (const signal of [voltage, current]) {
      expect(Number.isFinite(signal.magnitude)).toBe(true);
      expect(Math.abs(signal.magnitude / amplitude - 1)).toBeLessThan(1e-12);
    }
    expect(voltage.phase).toBeCloseTo(phase, 10);
    if (phase === 0) {
      expect(Math.abs(current.phase)).toBeCloseTo(180, 10);
    } else {
      expect(current.phase).toBeCloseTo(phase - 180, 10);
    }
  });
});
