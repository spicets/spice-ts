import { describe, expect, it } from 'vitest';
import { CurrentSource } from '../devices/current-source.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { parse } from './index.js';
import { parseSourceWaveform } from './waveform-parser.js';

describe('native source waveform numeric literals', () => {
  it.each(['V1', 'I1'].flatMap(name => [
    { name, card: 'SIN(0 1k5 1k 1m5)', expected: { type: 'sin', amplitude: 1000, frequency: 1000, delay: 0.001 } },
    { name, card: 'PULSE(0 1k5 1m5 1u 2u 3m 4m)', expected: { type: 'pulse', v2: 1000, delay: 0.001 } },
    { name, card: 'PWL(0 0 1m5 1k5)', expected: { type: 'pwl', points: [{ time: 0, value: 0 }, { time: 0.001, value: 1000 }] } },
  ]))('parses embedded scale amplitudes and times on $name $card', ({ name, card, expected }) => {
    const device = parse(`native literals\n${name} in 0 ${card}\nR1 in 0 1k\n.end`).compile().devices[0];
    expect(device).toBeInstanceOf(name[0] === 'V' ? VoltageSource : CurrentSource);
    expect((device as VoltageSource | CurrentSource).waveform).toMatchObject(expected);
  });

  it('keeps suffixes, exponents, defaults, DC and AC alongside a waveform', () => {
    expect(parseSourceWaveform(['V1', '1', '0', 'DC', '2k', 'SIN', '(', '1e-3', '2u', '3MEG', ')', 'AC', '4', '30'], 3))
      .toMatchObject({ type: 'sin', dc: 2000, offset: 0.001, amplitude: 0.000002, frequency: 3000000, ac: { magnitude: 4, phase: 30 } });
    expect(() => parseSourceWaveform(['V1', '1', '0', 'SIN', '(', '0', '1', 'bad', ')'], 3)).toThrow();
    expect(() => parseSourceWaveform(['V1', '1', '0', 'SIN', '(', '0', '1', ')', 'unknown=1'], 3)).toThrow();
  });

  it('accepts a resolved brace parameter in waveform arguments', () => {
    const device = parse('brace parameter\n.param amp=2k\nV1 in 0 SIN(0 {amp} 1k)\nR1 in 0 1k\n.end').compile().devices[0] as VoltageSource;
    expect(device.waveform).toMatchObject({ type: 'sin', amplitude: 2000 });
  });

  it.each(['EXP', 'SFFM', 'AM'])('converts %s arguments through the shared path', (kind) => {
    const actual = parseSourceWaveform(['V1', '1', '0', kind, '(', '1k5', '1m5', ')'], 3);
    const expected = parseSourceWaveform(['V1', '1', '0', kind, '(', '1000', '0.001', ')'], 3);
    expect(actual).toEqual(expected);
  });
});
