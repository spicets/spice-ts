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
.print ac vm(in)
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

  it.each(['V1', 'I1'].flatMap(source => [
    ['1k5', 1000], ['5m5il', 0.005], ['+2.5e1', 25], ['-2m5', -0.002], ['1e2k', 100000],
  ].map(([literal, value]) => [source, literal as string, value as number] as const)))(
    'matches native OP and AC for %s %s', async (source, literal, value) => {
      const result = await simulate(deck(source, literal));
      close(result.dc!.voltage('in'), source === 'V1' ? value : -value);
      close(result.ac!.voltage('in')[0].magnitude, Math.abs(value));
    },
  );

  it.each(['V1', 'I1'])('keeps standalone and leading DC values for %s', source => {
    expect(parseSourceWaveform([source, 'in', '0', '1k5'], 3)).toEqual({ type: 'dc', value: 1000 });
    expect(parseSourceWaveform([source, 'in', '0', 'DC', '5m5il'], 3)).toEqual({ type: 'dc', value: 0.005 });
    expect(parseSourceWaveform([source, 'in', '0', '1k5', 'SIN', '0', '1', '1'], 3))
      .toMatchObject({ type: 'sin', dc: 1000 });
  });

  it('rejects a long malformed DC number without quadratic backtracking', () => {
    const token = `${'1'.repeat(64000)}!`;
    const start = performance.now();
    expect(() => parseSourceWaveform(['V1', 'in', '0', 'DC', token], 3)).toThrow('Cannot parse number');
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('preserves generic RKM and transient argument parsing', () => {
    expect(parseNumber('1k5')).toBe(1500);
    expect(parseSourceWaveform(['V1', 'in', '0', 'SIN', '(', '1k5', '0', '1', ')'], 3))
      .toMatchObject({ type: 'sin', offset: 1500 });
  });
});
