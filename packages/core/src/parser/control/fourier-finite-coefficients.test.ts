import { describe, expect, it } from 'vitest';
import { ngspiceFourier } from './fourier.js';
import { simulate } from '../../simulate.js';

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

  it.each([1e-100, 1, 1e100, 1e307, 1e308])('retains coefficients across scale %s with mixed signs', scale => {
    const signal = time.map(t => 0.1 + 0.6 * Math.sin(2 * Math.PI * t + 0.4) + 0.2 * Math.sin(4 * Math.PI * t - 0.2));
    const reference = fourier(signal);
    const result = fourier(signal.map(x => x * scale));
    for (const i of [0, 1, 2]) {
      expect(Number.isFinite(result.harmonics[i].magnitude)).toBe(true);
      expect(Math.abs(result.harmonics[i].magnitude / scale - reference.harmonics[i].magnitude) / reference.harmonics[i].magnitude).toBeLessThan(1e-12);
      expect(result.harmonics[i].phase).toBeCloseTo(reference.harmonics[i].phase, 10);
    }
    expect(result.thd).toBeCloseTo(reference.thd, 10);
  });

  it('matches ngspice-47 on an ordinary-scale self-authored MIT deck', async () => {
    const deck = `Fourier finite coefficient control (MIT)
V1 out 0 SIN(0.3 0.7 1k 0 0 23)
R1 out 0 1k
.control
tran 1u 4m
fourier 1k v(out)
quit
.endc
.end
`;
    const result = (await simulate(deck)).control!.fourier![0];
    // ngspice-47 prints 0.3, 0.699997 and 23 for DC, fundamental magnitude and phase.
    expect(result.harmonics[0].magnitude).toBeCloseTo(0.3, 5);
    expect(result.harmonics[1].magnitude).toBeCloseTo(0.699997, 5);
    expect(result.harmonics[1].phase).toBeCloseTo(23, 3);
    expect(result.thd).toBeLessThan(1e-8);
  });
});
