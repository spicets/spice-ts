import { describe, expect, it } from 'vitest';
import { simulate, simulateStream } from './index.js';

describe('streamed AC magnitudes at finite scales', () => {
  it.each([
    [1e200, 0], [1e-200, 0], [1e200, 45], [1e-200, -45],
    [2, 0], [2, 45], [2, -45],
  ])('preserves voltage and current at amplitude %s and phase %s', async (amplitude, phase) => {
    const deck = `AC magnitude
V1 in 0 DC 0 AC ${amplitude} ${phase}
R1 in 0 1k
.ac lin 3 1 3
.end`;
    const batch = (await simulate(deck)).ac!;
    const points = [];
    for await (const point of simulateStream(deck)) {
      if ('frequency' in point) points.push(point);
    }
    expect(points.map(point => point.frequency)).toEqual(batch.frequencies);
    expect(points).toHaveLength(3);
    for (const [index, point] of points.entries()) {
      const voltage = point.voltages.get('in')!;
      const current = point.currents.get('V1')!;
      for (const [signal, expected] of [
        [voltage, amplitude], [current, amplitude * 0.001],
      ] as const) {
        expect(Number.isFinite(signal.magnitude)).toBe(true);
        expect(signal.magnitude).toBeGreaterThan(0);
        expect(Math.abs(signal.magnitude / expected - 1)).toBeLessThan(1e-12);
      }
      expect(voltage.phase).toBeCloseTo(phase, 10);
      expect(Math.abs(Math.abs(current.phase - phase) - 180)).toBeLessThan(1e-10);
      expect(voltage).toEqual(batch.voltage('in')[index]);
      expect(current).toEqual(batch.current('V1')[index]);
    }
  });
});
