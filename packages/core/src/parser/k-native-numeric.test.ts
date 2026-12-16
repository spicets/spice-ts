import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parseNumber } from './tokenizer.js';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';

const deck = (k: string) => `K coefficient regression
V1 in 0 dc 0 ac 1
Rs in primary 10
L1 primary 0 0.01
L2 out 0 0.04
R1 out 0 100
K1 L1 L2 ${k}
.ac lin 5 100 500
.end`;

function coefficient(k: string): number | undefined {
  const circuit = parse(deck(k));
  return (circuit as unknown as { descriptors: { type: string; value?: number }[] }).descriptors
    .find(component => component.type === 'K')?.value;
}

describe('K card native numeric semantics', () => {
  it('does not interpret embedded scale digits as RKM decimals', () => {
    expect(parseNumber('0m9')).toBeCloseTo(0.0009, 12);
    expect(coefficient('0m9')).toBe(0);
  });

  it.each([
    ['0.8', 0.8], ['+0.5', 0.5], ['-0.8', -0.8],
    ['1m5', 0.001], ['-2m2', -0.002], ['8e-1', 0.8],
    ['{0.25+0.25}', 0.5],
  ])('resolves %s to %s', (literal, expected) => {
    expect(coefficient(literal)).toBeCloseTo(expected, 14);
  });

  it('keeps invalid coefficients invalid', () => {
    expect(() => coefficient('garbage')).toThrow();
    expect(() => parse(deck('1.1')).compile()).toThrow();
  });

  it.each(['zero', 'nonzero'])('matches ngspice-47 AC for %s deck', async name => {
    const fixture = (extension: string) => new URL(`./k-native-numeric/${name}.${extension}`, import.meta.url);
    const source = readFileSync(fixture('cir'), 'utf8');
    const oracle = JSON.parse(readFileSync(fixture('json'), 'utf8')) as number[][];
    const result = (await simulate(source)).ac!;
    expect(result.frequencies).toEqual(oracle.map(row => row[0]));
    const maxima: number[] = [];
    for (const [node, column] of [['primary', 1], ['out', 3]] as const) {
      const phasors = result.voltage(node);
      const scale = Math.max(1e-12, ...oracle.map(row => Math.hypot(row[column]!, row[column + 1]!)));
      const errors = phasors.map((p, i) => {
        const angle = p.phase * Math.PI / 180;
        return Math.hypot(p.magnitude * Math.cos(angle) - oracle[i]![column]!,
          p.magnitude * Math.sin(angle) - oracle[i]![column + 1]!) / scale;
      });
      const max = Math.max(...errors);
      const rms = Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length);
      console.info(`${name} ${node}: matched=${errors.length} normalizedMax=${max} normalizedRms=${rms}`);
      maxima.push(max);
      if (name === 'nonzero' && node === 'out') expect(phasors[0]!.magnitude).toBeGreaterThan(0.1);
    }
    expect(Math.max(...maxima)).toBeLessThanOrEqual(1e-9);
  });
});
