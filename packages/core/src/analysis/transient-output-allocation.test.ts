import { describe, expect, it, vi } from 'vitest';
import { TransientResult } from '../results.js';
import type { TransientAnalysis } from '../types.js';
import { interpolateTransientOutput, TransientOutputGrid, interpolateOutputValue } from './transient-output.js';

describe('INTERP device output allocation', () => {
  it('does not map full-size intermediate arrays for saved device vectors', () => {
    const times = Array.from({ length: 151 }, (_, i) => i);
    const vectors = new Map(Array.from({ length: 12 }, (_, j) =>
      [`@r${j}[i]`, Float64Array.from(times, t => Math.sin(t + j))] as const));
    const input = new TransientResult(times, new Map(), new Map(), undefined, vectors);
    const analysis: TransientAnalysis = { type: 'tran', timestep: 1, stopTime: 150 };
    const originalMap = Array.prototype.map;
    let fullNumericArrays = 0;
    const spy = vi.spyOn(Array.prototype, 'map').mockImplementation(function (this: unknown[], callback, thisArg) {
      const output = originalMap.call(this, callback, thisArg);
      if (output.length >= 100 && output.every(value => typeof value === 'number')) fullNumericArrays++;
      return output;
    });
    try {
      const output = interpolateTransientOutput(input, analysis);
      expect(output.time).toHaveLength(151);
      expect(output.deviceVectors.size).toBe(12);
      // One mapped number[] is the output time grid; none are device intermediates.
      expect(fullNumericArrays).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves binary64 values and retained results across grid edge cases', () => {
    const analysis: TransientAnalysis = { type: 'tran', timestep: 0.5, startTime: 1, stopTime: 5 };
    const times = [0, 0.7, 1, 1.4, 2.4, 2.5, 4.2, 5];
    const source = Float64Array.from(times, (_, i) => Math.sin(i) * 1.23456789012345);
    const input = new TransientResult(times, new Map(), new Map(), undefined, new Map([['a', source], ['empty', new Float64Array()]]));
    const grid = new TransientOutputGrid(analysis);
    const points = times.flatMap((time, index) => {
      const point = grid.accept(time);
      return point ? [{ ...point, index }] : [];
    });
    const expected = (values: Float64Array) => Float64Array.from(points.map(({ index, fraction }) =>
      interpolateOutputValue(index === 0 ? 0 : values[index - 1], values[index], fraction)));
    const output = interpolateTransientOutput(input, analysis);
    expect(output.time).toEqual([1, 1.5, 2, 2.5, 5]);
    expect(output.time).toEqual(points.map(point => point.time));
    expect(points.some(point => point.fraction === 1)).toBe(true);
    expect(output.deviceVectors.get('a')).toEqual(expected(source));
    expect(output.deviceVectors.get('empty')).toEqual(expected(new Float64Array()));
    const retained = output.deviceVectors.get('a')!.slice();
    source.fill(42);
    interpolateTransientOutput(input, analysis);
    expect(output.deviceVectors.get('a')).toEqual(retained);
  });
});
