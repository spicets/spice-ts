import { describe, expect, it } from 'vitest';
import { frequencyGrid, frequencyPointCount, type FrequencySweepKind } from './frequency-grid.js';

describe('extreme logarithmic frequency sweeps', () => {
  it.each<FrequencySweepKind>(['ac', 'noise', 'sens', 'sp'])('rejects unrepresentable subnormal %s spacing', kind => {
    for (const [variation, points] of [['dec', 10], ['dec', 4], ['oct', 10]] as const) {
      const sweep = { variation, points, startFreq: Number.MIN_VALUE, stopFreq: 1e100 };
      expect(() => frequencyPointCount(sweep, 0, kind)).toThrow(/frequency.*resolution/i);
      expect(() => frequencyGrid(sweep, 0, kind)).toThrow(/frequency.*resolution/i);
    }
  });

  it.each<FrequencySweepKind>(['ac', 'noise', 'sens', 'sp'])('retains representable subnormal %s spacing', kind => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: Number.MIN_VALUE, stopFreq: 1e100 };
    const grid = frequencyGrid(sweep, 0, kind);
    expect(grid.length).toBe(frequencyPointCount(sweep, 0, kind));
    expect(grid.length).toBeGreaterThan(400);
    expect(grid.every((value, i) => Number.isFinite(value) && value > 0 && (i === 0 || value > grid[i - 1]))).toBe(true);
  });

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

  it.each<FrequencySweepKind>(['ac', 'noise', 'sens', 'sp'])('handles a bounded extreme OCT %s sweep', kind => {
    const sweep = { variation: 'oct' as const, points: 1, startFreq: 2 ** -600, stopFreq: 2 ** 600 };
    const grid = frequencyGrid(sweep, 1e-12, kind);
    expect(grid.length).toBe(frequencyPointCount(sweep, 1e-12, kind));
    expect(grid.length).toBe(kind === 'sens' ? 577 : 1201);
    for (let i = 0; i < grid.length; i++) {
      expect(Number.isFinite(grid[i]) && grid[i] > 0).toBe(true);
      if (i > 0) expect(grid[i]).toBeGreaterThan(grid[i - 1]);
      expect(Math.abs(Math.log2(grid[i]) - (-600 + i))).toBeLessThan(1e-10);
    }
    if (kind !== 'sens') expect(Math.abs(grid[grid.length - 1] / sweep.stopFreq - 1)).toBeLessThan(1e-12);
  });

  it.each([0, 1e-14])('includes the exact extreme AC octave endpoint at tolerance %s', tolerance => {
    const sweep = { variation: 'oct' as const, points: 1, startFreq: 2 ** -1020, stopFreq: 2 ** 440 };
    const grid = frequencyGrid(sweep, tolerance, 'ac');
    expect(frequencyPointCount(sweep, tolerance, 'ac')).toBe(1461);
    expect(grid).toHaveLength(1461);
    expect(grid[1460]).toBe(sweep.stopFreq);
    expect(grid.every((value, i) => Number.isFinite(value) && value > 0 && (i === 0 || value > grid[i - 1]))).toBe(true);
  });

  it.each<FrequencySweepKind>(['noise', 'sp'])('includes an exact extreme OCT endpoint for %s', kind => {
    const sweep = { variation: 'oct' as const, points: 10, startFreq: 2 ** -1020, stopFreq: 2 ** 741 };
    const grid = frequencyGrid(sweep, 0, kind);
    expect(frequencyPointCount(sweep, 0, kind)).toBe(17611);
    expect(grid).toHaveLength(17611);
    expect(grid[17610]).toBe(sweep.stopFreq);
    expect(grid.every((value, i) => Number.isFinite(value) && value > 0 && (i === 0 || value > grid[i - 1]))).toBe(true);
  });

  it.each<FrequencySweepKind>(['noise', 'sp'])('respects the extreme OCT stop boundary for %s', kind => {
    const startFreq = 2 ** -1020;
    for (const [stopFreq, count] of [[2 ** 400 * (1 - Number.EPSILON), 1420], [2 ** 400, 1421]]) {
      const sweep = { variation: 'oct' as const, points: 1, startFreq, stopFreq };
      const grid = frequencyGrid(sweep, 0, kind);
      expect(frequencyPointCount(sweep, 0, kind)).toBe(count);
      expect(grid).toHaveLength(count);
      expect(grid[count - 1]).toBeLessThanOrEqual(stopFreq);
      expect(grid[count - 1]).toBe(count === 1420 ? 2 ** 399 : 2 ** 400);
    }
  });

  it.each([1000, 2000])('avoids accumulated AC drift at %i points per decade', points => {
    const sweep = { variation: 'dec' as const, points, startFreq: 1e-200, stopFreq: 1e200 };
    const grid = frequencyGrid(sweep, 1e-12, 'ac');
    const expected = 400 * points + 1;
    expect(frequencyPointCount(sweep, 1e-12, 'ac')).toBe(expected);
    expect(grid).toHaveLength(expected);
    expect(Math.abs(grid[grid.length - 1] / sweep.stopFreq - 1)).toBeLessThan(1e-12);
    expect(grid.every((frequency, index) => Number.isFinite(frequency)
      && frequency > 0 && (index === 0 || frequency > grid[index - 1]))).toBe(true);
  });

  it.each<FrequencySweepKind>(['ac', 'noise', 'sp'])('rejects an overflowing tolerance limit for %s', kind => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: 1e-200, stopFreq: Number.MAX_VALUE };
    expect(() => frequencyPointCount(sweep, 1e-14, kind)).toThrow(/frequency.*limit/i);
    expect(() => frequencyGrid(sweep, 1e-14, kind)).toThrow(/frequency.*limit/i);
    const grid = frequencyGrid(sweep, 0, kind);
    expect(frequencyPointCount(sweep, 0, kind)).toBe(509);
    expect(grid).toHaveLength(509);
    expect(grid.every((value, i) => Number.isFinite(value) && value > 0 && (i === 0 || value > grid[i - 1]))).toBe(true);
  });

  it.each(['count', 'grid'] as const)('rejects sensitivity %s when a past-stop point overflows', operation => {
    const sweep = { variation: 'dec' as const, points: 51, startFreq: 1e-200, stopFreq: Number.MAX_VALUE };
    const run = () => operation === 'count'
      ? frequencyPointCount(sweep, 0, 'sens') : frequencyGrid(sweep, 0, 'sens');
    expect(run).toThrow(/frequency.*represent/i);
  });

  it('retains a finite sensitivity sweep near the maximum', () => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: 1e-200, stopFreq: Number.MAX_VALUE };
    const grid = frequencyGrid(sweep, 0, 'sens');
    expect(frequencyPointCount(sweep, 0, 'sens')).toBe(509);
    expect(grid).toHaveLength(509);
    expect(grid.every((value, i) => Number.isFinite(value) && value > 0 && (i === 0 || value > grid[i - 1]))).toBe(true);
  });

  it('includes the stretched AC endpoint at a tight tolerance near the finite maximum', () => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: 1e-200, stopFreq: 1e308 };
    const grid = frequencyGrid(sweep, 1e-14, 'ac');
    expect(frequencyPointCount(sweep, 1e-14, 'ac')).toBe(509);
    expect(grid).toHaveLength(509);
    expect(Math.abs(grid[508] / sweep.stopFreq - 1)).toBeLessThan(1e-12);
  });

  it.each([
    [1e200 * (1 - Number.EPSILON), 400],
    [1e200, 401],
    [1e200 * (1 + Number.EPSILON), 401],
  ])('selects stretched AC intervals at decade boundary %s', (stopFreq, count) => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: 1e-200, stopFreq };
    const grid = frequencyGrid(sweep, 0, 'ac');
    expect(frequencyPointCount(sweep, 0, 'ac')).toBe(count);
    expect(grid).toHaveLength(count);
    expect(grid[1] / sweep.startFreq).toBeCloseTo(count === 400 ? 10 ** (400 / 399) : 10, 10);
    expect(grid[count - 1]).toBe(stopFreq);
  });

  it('selects the correct stretched AC intervals near the finite maximum', () => {
    const stopFreq = Number.MAX_VALUE;
    const sweep = { variation: 'dec' as const, points: 1, startFreq: stopFreq * 1e-310, stopFreq };
    const grid = frequencyGrid(sweep, 0, 'ac');
    expect(frequencyPointCount(sweep, 0, 'ac')).toBe(311);
    expect(grid).toHaveLength(311);
    expect(Math.abs(grid[1] / (sweep.startFreq * 10) - 1)).toBeLessThan(1e-12);
    expect(grid.every((value, i) => Number.isFinite(value) && value > 0 && (i === 0 || value > grid[i - 1]))).toBe(true);
    expect(grid[310]).toBe(stopFreq);
  });

  it.each<FrequencySweepKind>(['noise', 'sens', 'sp'])('keeps the finite maximum-range %s endpoint at zero tolerance', kind => {
    const stopFreq = Number.MAX_VALUE;
    const sweep = { variation: 'dec' as const, points: 1, startFreq: stopFreq * 1e-310, stopFreq };
    const grid = frequencyGrid(sweep, 0, kind);
    expect(frequencyPointCount(sweep, 0, kind)).toBe(311);
    expect(grid).toHaveLength(311);
    expect(grid.every((frequency, index) => Number.isFinite(frequency) && frequency > 0
      && (index === 0 || frequency > grid[index - 1]))).toBe(true);
    expect(grid[310]).toBeLessThanOrEqual(stopFreq);
    expect(Math.abs(grid[310] / stopFreq - 1)).toBeLessThan(1e-12);
  });

  it('sizes an oversized extreme sweep without allocating the grid', () => {
    const sweep = { variation: 'dec' as const, points: 100_000, startFreq: 1e-200, stopFreq: 1e200 };
    for (const kind of ['ac', 'noise', 'sens', 'sp'] as const) {
      expect(frequencyPointCount(sweep, 1e-12, kind)).toBeGreaterThan(39_999_000);
    }
  });

  it.each<FrequencySweepKind>(['ac', 'noise', 'sens', 'sp'])('keeps representable near-maximum %s bounds', kind => {
    const sweep = { variation: 'dec' as const, points: 1, startFreq: 1e307, stopFreq: 1e308 };
    const grid = frequencyGrid(sweep, 1e-12, kind);
    expect(frequencyPointCount(sweep, 1e-12, kind)).toBe(2);
    expect(grid).toHaveLength(2);
    expect(grid.every(Number.isFinite)).toBe(true);
    expect(Math.abs(grid[1] / sweep.stopFreq - 1)).toBeLessThan(1e-12);
  });
});
