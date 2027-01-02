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
});
