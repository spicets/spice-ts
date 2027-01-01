import { describe, expect, it } from 'vitest';
import { VoltageSource } from './voltage-source.js';
import { CurrentSource } from './current-source.js';
import type { SinSource } from '../types.js';

describe('SIN finite phase reduction #3355', () => {
  for (const phase of [Number.MAX_VALUE, -Number.MAX_VALUE, 1e100, -1e100]) {
    it(`preserves the periodic value for phase ${phase}`, () => {
      const waveform: SinSource = {
        type: 'sin', offset: 0.25, amplitude: 2, frequency: 3,
        delay: 0.1, damping: 0.2, phase,
      };
      const voltage = new VoltageSource('V1', [0, -1], 0, waveform);
      const current = new CurrentSource('I1', [0, -1], waveform);
      for (const time of [0, 0.05, 0.1, 0.2]) {
        const t = Math.max(0, time - 0.1);
        const expected = 0.25 + 2 * Math.exp(-0.2 * t) *
          Math.sin(2 * Math.PI * 3 * t + ((phase % 360) * Math.PI) / 180);
        for (const actual of [voltage.getVoltageAtTime(time), current.getCurrentAtTime(time)]) {
          expect(Number.isFinite(actual)).toBe(true);
          expect(actual).toBeCloseTo(expected, 12);
        }
      }
    });
  }

  it('evaluates extreme phase at zero with no delay', () => {
    const waveform: SinSource = { type: 'sin', offset: 0, amplitude: 1, frequency: 1, phase: Number.MAX_VALUE };
    const expected = Math.sin((Number.MAX_VALUE % 360) * Math.PI / 180);
    expect(new VoltageSource('V1', [0, -1], 0, waveform).getVoltageAtTime(0)).toBeCloseTo(expected, 12);
    expect(new CurrentSource('I1', [0, -1], waveform).getCurrentAtTime(0)).toBeCloseTo(expected, 12);
  });

  it('retains ordinary phased and delayed SIN values', () => {
    const waveform: SinSource = {
      type: 'sin', offset: 1, amplitude: 2, frequency: 1,
      delay: 0.25, damping: 0.5, phase: 30,
    };
    const voltage = new VoltageSource('V1', [0, -1], 0, waveform);
    const current = new CurrentSource('I1', [0, -1], waveform);
    for (const time of [0, 0.125, 0.25, 0.5]) {
      const t = Math.max(0, time - 0.25);
      const expected = 1 + 2 * Math.exp(-0.5 * t) * Math.sin(2 * Math.PI * t + Math.PI / 6);
      expect(voltage.getVoltageAtTime(time)).toBeCloseTo(expected, 12);
      expect(current.getCurrentAtTime(time)).toBeCloseTo(expected, 12);
    }
  });
});
