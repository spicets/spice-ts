import { describe, expect, it } from 'vitest';
import { CurrentSource } from '../devices/current-source.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { parse } from './index.js';
import { parseSourceWaveform } from './waveform-parser.js';

describe('native source waveform numeric literals', () => {
  it.each(['V1', 'I1'])('parses embedded scale amplitudes and times on %s', (name) => {
    for (const [card, expected] of [
      ['SIN(0 1k5 1k 1m5)', { type: 'sin', amplitude: 1000, frequency: 1000, delay: 0.001 }],
      ['PULSE(0 1k5 1m5 1u 2u 3m 4m)', { type: 'pulse', v2: 1000, delay: 0.001 }],
      ['PWL(0 0 1m5 1k5)', { type: 'pwl', points: [{ time: 0, value: 0 }, { time: 0.001, value: 1000 }] }],
    ] as const) {
      const device = parse(`native literals\n${name} in 0 ${card}\nR1 in 0 1k\n.end`).compile().devices[0];
      expect(device).toBeInstanceOf(name[0] === 'V' ? VoltageSource : CurrentSource);
      expect((device as VoltageSource | CurrentSource).waveform).toMatchObject(expected);
    }
  });

  it.each(['EXP', 'SFFM', 'AM'])('converts %s arguments through the shared path', (kind) => {
    const actual = parseSourceWaveform(['V1', '1', '0', kind, '(', '1k5', '1m5', ')'], 3);
    const expected = parseSourceWaveform(['V1', '1', '0', kind, '(', '1000', '0.001', ')'], 3);
    expect(actual).toEqual(expected);
  });
});
