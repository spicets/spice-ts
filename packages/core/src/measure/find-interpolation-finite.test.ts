import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { complexVector, realVector } from '../parser/control/vector.js';
import { getMeasure2, type MeasurePlot } from './measure2.js';

// Self-authored vectors and deck, MIT license. Extreme expectations are analytic.
function plotOf(type: string, scale: number[], values: number[], complex = false): MeasurePlot {
  const name = type === 'dc' ? 'v-sweep' : type === 'ac' ? 'frequency' : 'time';
  const axis = realVector(name, scale);
  const out = complex ? complexVector('v(out)', values, values.map(() => 0), axis) : realVector('v(out)', values, axis);
  return { type, scale: axis, vector: key => key === name ? axis : key === 'v(out)' ? out : undefined };
}

const deck = [
  'Self-authored FIND interpolation',
  'v1 out 0 pwl(0 0 1m 1 2m 0)',
  'r1 out 0 1k',
  '.tran 100u 2m',
  '.measure tran card find v(out) at=0.55m',
  '.control',
  'run',
  'meas tran control find v(out) at=0.55m',
  '.endc',
  '.end',
].join('\n');

describe('FIND finite interpolation', () => {
  it.each([0, 0.25, 0.5, 0.75, 1])('preserves opposite extreme endpoints at %s', at => {
    for (const sign of [-1, 1]) {
      const result = getMeasure2(['tran', 'mid', 'find', 'v(out)', `at=${at}`], plotOf('tran', [0, 1], [-sign * 1e308, sign * 1e308]));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.error);
      const expected = sign * (2 * at - 1) * 1e308;
      expect(Number.isFinite(result.value)).toBe(true);
      if (expected === 0) expect(Math.abs(result.value)).toBeLessThan(1e-12);
      else expect(Math.abs((result.value - expected) / expected)).toBeLessThan(1e-14);
    }
  });

  it.each([
    ['dc', [-1e308, 1e308], [-1e308, 1e308], 0, 0],
    ['dc', [1e308, -1e308], [1e308, -1e308], 0, 0],
    ['dc', [-1e308, 1e308], [1, 3], 0, 2],
    ['tran', [2, 4], [-1e308, 1e308], 2.5, -5e307],
    ['tran', [0, 1e308], [0, 2], 5e307, 1],
  ] as const)('handles %s scale %j at %s', (type, scale, values, at, expected) => {
    const result = getMeasure2([type, 'x', 'find', 'v(out)', `at=${at}`], plotOf(type, [...scale], [...values]));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    if (expected === 0) expect(Math.abs(result.value)).toBeLessThan(1e-12);
    else expect(Math.abs((result.value - expected) / expected)).toBeLessThan(1e-14);
  });

  it('retains ordinary real DC and complex AC sampling', () => {
    expect(getMeasure2(['dc', 'x', 'find', 'v(out)', 'at=1.5'], plotOf('dc', [2, 1], [4, 2])))
      .toEqual({ ok: true, value: 3 });
    expect(getMeasure2(['ac', 'x', 'find', 'v(out)', 'at=15'], plotOf('ac', [10, 20], [2, 4], true)))
      .toEqual({ ok: true, value: 3 });
  });

  it('preserves structured missing and out-of-window errors', () => {
    const plot = plotOf('tran', [0, 1], [0, 1]);
    expect(getMeasure2(['tran', 'x', 'find', 'v(missing)', 'at=0.5'], plot)).toMatchObject({ ok: false });
    expect(getMeasure2(['tran', 'x', 'find', 'v(out)', 'at=2'], plot))
      .toEqual({ ok: false, error: 'measure  x  find(AT) : out of interval' });
  });

  it('evaluates the same ordinary FIND deck through .measure and control meas', async () => {
    const result = await simulate(deck);
    expect(result.measurements?.[0]).toMatchObject({ name: 'card', status: 'ok', value: expect.closeTo(0.55, 10) });
    expect(result.control?.measurements[0]).toMatchObject({ name: 'control', status: 'ok', value: expect.closeTo(0.55, 10) });
  });
});
