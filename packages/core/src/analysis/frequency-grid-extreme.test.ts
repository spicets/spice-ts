import { describe, expect, it } from 'vitest';
import { frequencyGrid, frequencyPointCount, type FrequencySweepKind } from './frequency-grid.js';

describe('extreme logarithmic frequency sweeps', () => {
  it.each<FrequencySweepKind>(['ac', 'noise', 'sens', 'sp'])('retains a 400-decade %s grid', kind => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: 1e-200, stopFreq: 1e200 };
    const grid = frequencyGrid(sweep, 1e-12, kind);
    expect(frequencyPointCount(sweep, 1e-12, kind)).toBe(401);
    expect(grid).toHaveLength(401);
    expect(Math.abs(grid[0] / sweep.startFreq - 1)).toBeLessThan(1e-12);
    expect(Math.abs(grid[400] / sweep.stopFreq - 1)).toBeLessThan(1e-12);
    for (let i = 0; i < grid.length; i++) {
      expect(Number.isFinite(grid[i]) && grid[i] > 0).toBe(true);
      if (i > 0) expect(grid[i]).toBeGreaterThan(grid[i - 1]);
      expect(Math.abs(Math.log10(grid[i]) - (-200 + i))).toBeLessThan(1e-10);
    }
  });
});
