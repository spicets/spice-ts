import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

describe('AC magnitude at extreme finite scales', () => {
  it.each([1e200, 1e-200])('preserves voltage and source current at amplitude %s', async (amplitude) => {
    const result = await simulate(`
      V1 out 0 AC ${amplitude} 0
      R1 out 0 1
      .ac lin 1 1 1
      .end
    `);
    for (const signal of [result.ac!.voltage('out')[0], result.ac!.current('V1')[0]]) {
      expect(Number.isFinite(signal.magnitude)).toBe(true);
      expect(Math.abs(signal.magnitude / amplitude - 1)).toBeLessThan(1e-12);
    }
  });
});
