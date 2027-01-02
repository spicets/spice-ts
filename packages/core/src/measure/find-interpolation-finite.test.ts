import { describe, expect, it } from 'vitest';
import { realVector } from '../parser/control/vector.js';
import { getMeasure2, type MeasurePlot } from './measure2.js';

// Self-authored regression vectors, MIT license. Expected values are analytic.
function plotOf(scale: number[], values: number[]): MeasurePlot {
  const time = realVector('time', scale);
  const out = realVector('v(out)', values, time);
  return { type: 'tran', scale: time, vector: name => name === 'time' ? time : name === 'v(out)' ? out : undefined };
}

describe('FIND finite interpolation', () => {
  it('preserves the midpoint of opposite extreme values', () => {
    expect(getMeasure2(['tran', 'mid', 'find', 'v(out)', 'at=0.5'], plotOf([0, 1], [-1e308, 1e308])))
      .toEqual({ ok: true, value: 0 });
  });
});
