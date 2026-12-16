import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Original MIT-licensed deck. Reference: ngspice-47, see benchmarks/SOURCES.md.
const deck = (count: string, variation = 'lin') => `AC point count
V1 in 0 AC 1
R1 in 0 1k
.ac ${variation} ${count} 1 20
.end`;

describe('AC point-count native numeric literals', () => {
  it.each(['2e1', '0.02k'])('matches ngspice for %s across all 20 points', async count => {
    const ac = (await simulate(deck(count))).ac!;
    expect([...ac.frequencies]).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    const voltage = ac.voltage('in');
    expect(voltage).toHaveLength(20);
    const errors = voltage.map(({ magnitude, phase }) => {
      const radians = phase * Math.PI / 180;
      return Math.hypot(magnitude * Math.cos(radians) - 1, magnitude * Math.sin(radians));
    });
    console.info(count, 'complex max', Math.max(...errors), 'rms', Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length));
    for (const error of errors) expect(error).toBeLessThanOrEqual(1e-12);
  });

  it.each([['2.1', 2], ['2.5', 3], ['2.9', 3]])('coerces %s to %i as ngspice IF_INTEGER', (count, points) => {
    expect(parse(deck(count)).compile().analyses[0]).toMatchObject({ points });
  });

  it.each(['bad', '1e999', '-1', '1+2', '1.2.3'])('rejects invalid count %s with location', count => {
    expect(() => parse(deck(count))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, context: `.ac lin ${count} 1 20` }));
  });

  it('preserves zero count for existing decks', () => {
    expect(parse(deck('0')).compile().analyses[0]).toMatchObject({ points: 0 });
  });

  it.each(['lin', 'dec', 'oct'])('parses native literals for %s', variation => {
    for (const count of ['20', '2e1', '0.02k']) {
      expect(parse(deck(count, variation)).compile().analyses[0]).toMatchObject({ type: 'ac', variation, points: 20 });
    }
  });
});
