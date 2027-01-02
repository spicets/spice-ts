import { describe, expect, it } from 'vitest';
import { VoltageSource, evaluatePulse } from './voltage-source.js';
import { CurrentSource } from './current-source.js';
import type { PulseSource } from '../types.js';

const pulse: PulseSource = {
  type: 'pulse', v1: 0, v2: 1, delay: 0,
  rise: 2e-301, width: 4e-301, fall: 2e-301, period: 1e-300,
};

function reference(phase: number): number {
  const x = phase / pulse.period;
  if (x <= 0 || x >= 0.8) return 0;
  if (x < 0.2) return x / 0.2;
  if (x <= 0.6) return 1;
  return (0.8 - x) / 0.2;
}

describe('finite PULSE period reduction', () => {
  it('preserves the finite phase when the cycle quotient overflows', () => {
    expect(evaluatePulse(pulse, 1e20)).toBeCloseTo(0.500012833518872, 12);
  });

  it('matches independently reduced phases and both source paths across all segments', () => {
    const voltage = new VoltageSource('v', [0, -1], 0, pulse);
    const current = new CurrentSource('i', [0, -1], pulse);
    const times = [1e20, 2e20, 3e20, 4e20, 5e20, 6e20, 7e20, 8e20, 9e20];
    const samples = times.map(time => {
      expect(time / pulse.period).toBe(Infinity);
      const phase = time % pulse.period;
      const expected = reference(phase);
      const value = evaluatePulse(pulse, time);
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value - expected)).toBeLessThanOrEqual(1e-12);
      expect(value).toBe(evaluatePulse(pulse, phase));
      expect(voltage.getVoltageAtTime(time)).toBe(value);
      expect(current.getCurrentAtTime(time)).toBe(value);
      return { phase: phase / pulse.period, value };
    }).sort((a, b) => a.phase - b.phase);
    const rise = samples.filter(sample => sample.phase < 0.2);
    const fall = samples.filter(sample => sample.phase > 0.6 && sample.phase < 0.8);
    expect(rise.length).toBeGreaterThanOrEqual(2);
    expect(fall.length).toBeGreaterThanOrEqual(2);
    expect(rise[1].value).toBeGreaterThan(rise[0].value);
    expect(fall[1].value).toBeLessThan(fall[0].value);
    expect(samples.some(sample => sample.phase > 0.2 && sample.phase < 0.6 && sample.value === 1)).toBe(true);
    expect(samples.some(sample => sample.phase > 0.8 && sample.value === 0)).toBe(true);
  });

  it('preserves ordinary rounding, exact period, delay and phase', () => {
    const ordinary = { ...pulse, delay: 2, rise: 0.2, width: 0.4, fall: 0.2, period: 1 };
    expect(evaluatePulse(ordinary, 1)).toBe(0);
    expect(evaluatePulse(ordinary, 2)).toBe(0);
    expect(evaluatePulse(ordinary, 3)).toBe(0);
    for (const time of [2.1, 3.1, 4.3, 5.7, 6.9]) {
      let t = time - ordinary.delay;
      if (t > ordinary.period) t -= ordinary.period * Math.floor(t / ordinary.period);
      expect(evaluatePulse(ordinary, time)).toBe(evaluatePulse({ ...ordinary, delay: 0 }, t));
    }
    const shifted = { ...ordinary, phase: 90 };
    expect(evaluatePulse(shifted, 2.85)).toBeCloseTo(0.5, 12);
    expect(evaluatePulse(shifted, 2.7)).toBe(0);
  });

  it('keeps bounded pulse-train and timestep edge defaults', () => {
    const bounded = { ...pulse, pulses: 2 };
    expect(evaluatePulse(bounded, 1e20)).toBe(0);
    expect(evaluatePulse(bounded, 1.1e-300)).toBeCloseTo(0.5, 12);
    const ideal = { ...pulse, rise: 0, fall: 0 };
    expect(evaluatePulse(ideal, 1e20, 2e-301)).toBeCloseTo(reference(1e20 % pulse.period), 12);
  });
});
