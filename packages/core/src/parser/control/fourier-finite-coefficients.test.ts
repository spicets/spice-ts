import { describe, expect, it } from 'vitest';
import { ngspiceFourier } from './fourier.js';

const time = Float64Array.from({ length: 200 }, (_, i) => i / 200);
const fourier = (values: Float64Array) => ngspiceFourier('signal', time, values, 1, 5, 200, 0, 1);

describe('finite Fourier coefficients', () => {
  it('keeps a large constant DC coefficient finite', () => {
    expect(fourier(time.map(() => 1e307)).harmonics[0].magnitude / 1e307).toBeCloseTo(1, 12);
  });

  it('preserves a large mixed-sign signal relative to its unit-scale coefficients', () => {
    const signal = time.map(t => 0.3 + 0.7 * Math.sin(2 * Math.PI * t + 0.4) + 0.2 * Math.sin(4 * Math.PI * t - 0.2));
    const reference = fourier(signal);
    const scaled = fourier(signal.map(x => x * 1e307));
    for (const i of [0, 1, 2]) {
      expect(Number.isFinite(scaled.harmonics[i].magnitude)).toBe(true);
      expect(Math.abs(scaled.harmonics[i].magnitude / 1e307 - reference.harmonics[i].magnitude) / reference.harmonics[i].magnitude).toBeLessThan(1e-12);
      expect(scaled.harmonics[i].phase).toBeCloseTo(reference.harmonics[i].phase, 10);
    }
    expect(scaled.thd).toBeCloseTo(reference.thd, 10);
  });
});
