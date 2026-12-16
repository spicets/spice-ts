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
    for (const { magnitude, phase } of voltage) {
      const radians = phase * Math.PI / 180;
      expect(Math.abs(magnitude * Math.cos(radians) - 1)).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(magnitude * Math.sin(radians))).toBeLessThanOrEqual(1e-12);
    }
  });

  it.each(['lin', 'dec', 'oct'])('parses native literals for %s', variation => {
    for (const count of ['20', '2e1', '0.02k']) {
      expect(parse(deck(count, variation)).compile().analyses[0]).toMatchObject({ type: 'ac', variation, points: 20 });
    }
  });
});
