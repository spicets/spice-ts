import { describe, expect, it } from 'vitest';
import { CurrentSource } from './current-source.js';
import { VoltageSource } from './voltage-source.js';
import type { SourceWaveform } from '../types.js';

// Self-authored regression cases, MIT licensed. Quarter-cycle reference: sin(2*pi*(1e308 * 2.5e-309)) = 1.
const time = 2.5e-309;
const cases: Array<[string, SourceWaveform, number]> = [
  ['SIN carrier', { type: 'sin', offset: 0, amplitude: 1, frequency: 1e308 }, 1],
  ['SFFM carrier', { type: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 1e308, signalFrequency: 1, modulationIndex: 0 }, 1],
  ['AM carrier', { type: 'am', offset: 0, carrierAmplitude: 1, modulationAmplitude: 0, carrierFrequency: 1e308, modulationFrequency: 1 }, 1],
  ['SFFM signal', { type: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 1.5e308, signalFrequency: 1e308, modulationIndex: 1, carrierPhase: -135 }, Math.sin(1)],
  ['AM modulation', { type: 'am', offset: 0, carrierAmplitude: 0, modulationAmplitude: 1, carrierFrequency: 0, modulationFrequency: 1e308, carrierPhase: 90 }, 1],
];

describe('finite source frequency products', () => {
  it.each(cases)('%s stays finite for voltage and current sources', (_name, waveform, expected) => {
    const voltage = new VoltageSource('V1', [0, -1], 0, waveform);
    const current = new CurrentSource('I1', [0, -1], waveform);
    expect(voltage.getVoltageAtTime(time)).toBeCloseTo(expected, 12);
    expect(current.getCurrentAtTime(time)).toBeCloseTo(expected, 12);
  });

  it.each(cases)('%s reverses polarity with a half-cycle phase shift', (_name, waveform, expected) => {
    const reversed: SourceWaveform = waveform.type === 'sin' ? { ...waveform, phase: 180 }
      : waveform.type === 'sffm' ? { ...waveform, carrierPhase: (waveform.carrierPhase ?? 0) + 180 }
      : waveform.type === 'am' ? { ...waveform, carrierPhase: (waveform.carrierPhase ?? 0) + 180 }
      : waveform;
    expect(new VoltageSource('V1', [0, -1], 0, reversed).getVoltageAtTime(time)).toBeCloseTo(-expected, 12);
    expect(new CurrentSource('I1', [0, -1], reversed).getCurrentAtTime(time)).toBeCloseTo(-expected, 12);
  });

  it('preserves delay and phase semantics and handles large representable cycles', () => {
    const sin: SourceWaveform = { type: 'sin', offset: 2, amplitude: 1, frequency: 1e308, delay: time, phase: 90 };
    const source = new VoltageSource('V', [0, -1], 0, sin);
    expect(source.getVoltageAtTime(0)).toBeCloseTo(3, 12);
    expect(source.getVoltageAtTime(time * 2)).toBeCloseTo(2, 12);
    expect(Number.isFinite(source.getVoltageAtTime(1))).toBe(true);
    for (const [, waveform] of cases.slice(1)) {
      if (waveform.type !== 'sffm' && waveform.type !== 'am') continue;
      const delayed = new CurrentSource('I', [0, -1], { ...waveform, delay: time });
      expect(delayed.getCurrentAtTime(time)).toBe(0);
      expect(Number.isFinite(delayed.getCurrentAtTime(time * 2))).toBe(true);
    }
  });

  it('preserves ordinary default frequencies for both source types', () => {
    const sffm: SourceWaveform = { type: 'sffm', offset: 0, amplitude: 1 };
    const am: SourceWaveform = { type: 'am', offset: 0, carrierAmplitude: 1 };
    for (const waveform of [sffm, am]) {
      const voltage = new VoltageSource('V', [0, -1], 0, waveform);
      const current = new CurrentSource('I', [0, -1], waveform);
      voltage.setTransientTimestep(0.01, 1);
      current.setTransientTimestep(0.01, 1);
      const t = 0.001;
      const expected = waveform.type === 'sffm'
        ? Math.sin(2 * Math.PI * 5 * t + 0.01 * Math.sin(2 * Math.PI * 500 * t))
        : (1 + Math.sin(2 * Math.PI * 5 * t)) * Math.sin(2 * Math.PI * 500 * t);
      expect(voltage.getVoltageAtTime(t)).toBe(expected);
      expect(current.getCurrentAtTime(t)).toBe(expected);
    }
  });
});
