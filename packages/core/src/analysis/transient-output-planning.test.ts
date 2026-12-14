import { describe, expect, it, vi } from 'vitest';
import { TransientResult } from '../results.js';
import { interpolateTransientOutput, TransientOutputGrid } from './transient-output.js';

describe('INTERP output planning', () => {
  it('does not allocate public or pushed point metadata for each output', () => {
    const time = Array.from({ length: 1201 }, (_, i) => i);
    const vectors = new Map(Array.from({ length: 12 }, (_, i) => [`v${i}`, time.map(x => x + i)]));
    const input = new TransientResult(time, vectors, new Map());
    const accept = vi.spyOn(TransientOutputGrid.prototype, 'accept');
    const originalPush = Array.prototype.push;
    let pushedPoints = 0;
    Array.prototype.push = function (...items: unknown[]) {
      for (const item of items) {
        if (item !== null && typeof item === 'object' && 'index' in item && 'time' in item && 'fraction' in item) pushedPoints++;
      }
      return originalPush.apply(this, items);
    };
    try {
      const output = interpolateTransientOutput(input, { type: 'tran', timestep: 1, stopTime: 1200 });
      expect(output.time).toHaveLength(1201);
      expect(output.voltages.size).toBe(12);
      expect([accept.mock.calls.length, pushedPoints]).toEqual([0, 0]);
    } finally {
      accept.mockRestore();
      Array.prototype.push = originalPush;
    }
  });

  it('retains independent public points and prior state after discarded and sparse samples', () => {
    const grid = new TransientOutputGrid({ type: 'tran', timestep: 0.5, startTime: 1, stopTime: 5 });
    const points = [0, 0.7, 1, 1.4, 2.4, 2.5, 4.2, 5].map(t => grid.accept(t));
    expect(points).toEqual([undefined, undefined, { time: 1, fraction: 1 }, undefined,
      { time: 1.5, fraction: (1.5 - 1.4) / (2.4 - 1.4) },
      { time: 2, fraction: (2 - 2.4) / (2.5 - 2.4) },
      { time: 2.5, fraction: (2.5 - 2.5) / (4.2 - 2.5) }, { time: 5, fraction: 1 }]);
    expect(points[2]).not.toBe(points[4]);
    const retained = { ...points[4]! };
    grid.accept(5.5);
    expect(points[4]).toEqual(retained);
  });

  it('matches the prechange algorithm and preserves retained arrays', () => {
    const analysis = { type: 'tran' as const, timestep: 0.5, startTime: 1, stopTime: 5 };
    const time = [0, 0.7, 1, 1.4, 2.4, 2.5, 4.2, 5];
    const source = time.map((_, i) => Math.sin(i));
    const input = new TransientResult(time, new Map([['v', source], ['empty', []]]), new Map(), undefined,
      new Map([['device', Float64Array.from(source)]]));
    // Frozen reference: prechange accepted-point state machine and interpolation order.
    let next = analysis.startTime + analysis.timestep, previous = 0;
    const points: { index: number; time: number; fraction: number }[] = [];
    time.forEach((t, index) => {
      let point: { time: number; fraction: number } | undefined;
      if (t === analysis.startTime || t >= analysis.stopTime) point = { time: t, fraction: 1 };
      else if (t >= next) {
        point = { time: next, fraction: t === next ? 1 : (next - previous) / (t - previous) };
        next += analysis.timestep;
      }
      previous = t;
      if (point) points.push({ index, ...point });
    });
    const expected = (values: ArrayLike<number>) => points.map(({ index, fraction }) => {
      const current = values[index];
      return fraction === 1 ? current : (index === 0 ? 0 : values[index - 1]) + fraction * (current - (index === 0 ? 0 : values[index - 1]));
    });
    const output = interpolateTransientOutput(input, analysis);
    expect(output.time).toEqual(points.map(p => p.time));
    expect(output.voltages.get('v')).toEqual(expected(source));
    expect(output.voltages.get('empty')).toEqual(expected([]));
    expect(output.deviceVectors.get('device')).toEqual(Float64Array.from(expected(source)));
    const snapshot = output.voltages.get('v')!.slice();
    const snapshotTime = output.time.slice();
    const snapshotDevice = output.deviceVectors.get('device')!.slice();
    source.fill(42);
    input.deviceVectors.get('device')!.fill(42);
    interpolateTransientOutput(input, analysis);
    expect(output.voltages.get('v')).toEqual(snapshot);
    expect(output.time).toEqual(snapshotTime);
    expect(output.deviceVectors.get('device')).toEqual(snapshotDevice);
  });
});
