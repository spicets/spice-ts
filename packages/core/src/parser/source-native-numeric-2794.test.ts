import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parseNumber } from './tokenizer.js';
import { parseSourceWaveform } from './waveform-parser.js';
import { simulate } from '../simulate.js';
import type { CurrentSource } from '../devices/current-source.js';
import type { VoltageSource } from '../devices/voltage-source.js';

// Self-authored MIT-licensed decks, compared with ngspice-47.
const deck = (source: string, value: string) => `Source numeric oracle
${source} in 0 DC ${value} AC ${value} 0
R1 in 0 1
.op
.ac lin 1 1k 1k
.end`;

const close = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected) * 1e-9));
};

describe('native independent source numbers (#2794)', () => {
  it.each(['V1', 'I1'])('parses DC, magnitude and phase for %s', source => {
    const parsed = parse(deck(source, '1k5')).compile().devices.find(d => d.name === source) as VoltageSource | CurrentSource;
    expect(parsed.waveform).toEqual({ type: 'ac', dc: 1000, magnitude: 1000, phase: 0 });
    expect(parseSourceWaveform([source, 'in', '0', 'DC', '5m5il', 'AC', '1e2k', '-1k5'], 3))
      .toEqual({ type: 'ac', dc: 0.005, magnitude: 100000, phase: -1000 });
  });

  it.each(['V1', 'I1'])('matches native OP and AC for %s', async source => {
    const result = await simulate(deck(source, '1k5'));
    close(result.dc!.voltage('in'), source === 'V1' ? 1000 : -1000);
    close(result.ac!.voltage('in')[0].magnitude, 1000);
  });

  it('preserves generic RKM and transient argument parsing', () => {
    expect(parseNumber('1k5')).toBe(1500);
    expect(parseSourceWaveform(['V1', 'in', '0', 'SIN', '(', '1k5', '0', '1', ')'], 3))
      .toMatchObject({ type: 'sin', offset: 1500 });
  });
});
