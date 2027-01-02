import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { realVector } from '../parser/control/vector.js';
import { getMeasure2, type MeasurePlot } from './measure2.js';

// Self-authored vectors and deck, MIT license. Extreme expectations are analytic.
function plotOf(scale: number[], values: number[]): MeasurePlot {
  const axis = realVector('time', scale);
  const out = realVector('v(out)', values, axis);
  return { type: 'tran', scale: axis, vector: key => key === 'time' ? axis : key === 'v(out)' ? out : undefined };
}

const deck = [
  'Self-authored AVG regression',
  'v1 out 0 2',
  'r1 out 0 1k',
  '.tran 100u 2m',
  '.measure tran card avg v(out)',
  '.control',
  'run',
  'meas tran control avg v(out)',
  '.endc',
  '.end',
].join('\n');

describe('finite AVG', () => {
  it.each([
    [[0, 1], [1e308, 1e308], 1e308],
    [[0, 1], [-1e308, -1e308], -1e308],
    [[0, 2], [9e307, 9e307], 9e307],
    [[0, 3], [8e307, 8e307], 8e307],
    [[0, 1], [8e307, 1.2e308], 1e308],
    [[0, 1, 3], [8e307, 1e308, 1.2e308], (3.1 / 3) * 1e308],
  ])('preserves finite average of %j on %j', (scale, values, expected) => {
    const result = getMeasure2(['tran', 'a', 'avg', 'v(out)'], plotOf(scale, values));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(Number.isFinite(result.value)).toBe(true);
    expect(Math.abs((result.value - expected) / expected)).toBeLessThan(1e-14);
  });

  it.each([
    [[0, 1, 2, 3, 4, 5, 6, 7, 8], [0, 1e308, 1e308, 0, -1e308, -1e308, 0, 1e-100, 0], 1.25e-101],
    [[0, 1e-308, 2e-308, 1e308], [1e308, 1e308, 0, 0], 1.5e-308],
  ])('preserves small contributions after overflow', (scale, values, expected) => {
    const result = getMeasure2(['tran', 'a', 'avg', 'v(out)'], plotOf(scale, values));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(Math.abs((result.value - expected) / expected)).toBeLessThan(1e-14);
  });

  it.each([
    [[0, 1], [2, 4], 3],
    [[0, 1], [-2, -4], -3],
    [[0, 1, 3], [0, 2, 4], 7 / 3],
  ])('preserves ordinary weighted averages', (scale, values, expected) => {
    const result = getMeasure2(['tran', 'a', 'avg', 'v(out)'], plotOf(scale, values));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.value).toBeCloseTo(expected, 14);
  });

  it('uses only samples inside FROM and TO without interpolating edges', () => {
    const result = getMeasure2(['tran', 'a', 'avg', 'v(out)', 'from=0.5', 'to=3.5'], plotOf([0, 1, 3, 4], [100, 2, 4, 100]));
    expect(result).toMatchObject({ ok: true, value: 3 });
  });

  it('evaluates the ordinary deck through .measure and control meas', async () => {
    const result = await simulate(deck);
    expect(result.measurements?.[0]).toMatchObject({ name: 'card', status: 'ok', value: expect.closeTo(2, 10) });
    expect(result.control?.measurements[0]).toMatchObject({ name: 'control', status: 'ok', value: expect.closeTo(2, 10) });
  });
});
