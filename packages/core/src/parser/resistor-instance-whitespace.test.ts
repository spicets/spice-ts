import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (suffix: string, model = '') => `resistor whitespace
V1 in 0 DC 1 AC 1
R1 in out 1k ${suffix}
R2 out 0 1k
${model}
.op
.end`;

async function output(source: string): Promise<number> {
  const result = await simulate(source);
  return result.dc!.voltage('out');
}

describe('resistor whitespace instance parameters', () => {
  it('distinguishes a multiplier pair from a positional model named m', async () => {
    expect(await output(deck('m 2'))).toBeCloseTo(2 / 3, 10);
    expect(await output(deck('m=2'))).toBeCloseTo(2 / 3, 10);
    expect(await output(deck('m 2', '.model m r (r=3k)'))).toBeCloseTo(0.998003992015968, 10);
    expect(await output(deck('m=2', '.model m r (r=3k)'))).toBeCloseTo(2 / 3, 10);
  });

  it('resolves local model shadowing without leaking it to the top level', async () => {
    const source = `local model scope
V1 in 0 1
R1 in outer 1k m 2
R2 outer 0 1k
.subckt cell a b
R3 a b 1k m 2
.model m r (r=3k)
.ends
X1 in inner cell
R4 inner 0 1k
.op
.end`;
    const result = await simulate(source);
    expect(result.dc!.voltage('outer')).toBeCloseTo(2 / 3, 10);
    expect(result.dc!.voltage('inner')).toBeCloseTo(0.998003992015968, 10);
  });

  it('prefers a local resistor model over a same-named global model', async () => {
    const source = `local shadow
V1 in 0 1
.model m r (tc1=0)
.subckt cell a b
R3 a b 1k m 2
.model m r (tc1=0.1)
.ends
X1 in inner cell
R4 inner 0 1k
.temp 37
.op
.end`;
    const result = await simulate(source);
    expect(result.dc!.voltage('inner')).toBeCloseTo(0.9960159362549801, 10);
  });

  it.each([
    ['m', [0.5, 0.6666666666666666, 0.75]],
    ['scale', [0.5, 0.3333333333333333, 0.25]],
  ] as const)('matches native OP values for %s pairs and assignments', async (key, expected) => {
    for (let i = 0; i < expected.length; i++) {
      const spaced = await output(deck(`${key} ${i + 1}`));
      const equals = await output(deck(`${key}=${i + 1}`));
      expect(Math.abs(spaced - equals)).toBeLessThanOrEqual(1e-12 * Math.abs(equals) + 1e-12);
      expect(Math.abs(spaced - expected[i])).toBeLessThanOrEqual(1e-6 * Math.abs(expected[i]) + 1e-10);
    }
  });

  it('matches native AC resistance for three numeric suffix values', async () => {
    for (const [value, expected] of [['1k', 0.5], ['2k', 1 / 3], ['3k', 0.25]] as const) {
      const acDeck = (param: string) => `resistor whitespace
V1 in 0 DC 1 AC 1
R1 in out 1k ${param}
R2 out 0 1k
.ac lin 1 1k 1k
.end`;
      const spaced = (await simulate(acDeck(`ac ${value}`))).ac!.voltage('out')[0].magnitude;
      const equals = (await simulate(acDeck(`ac=${value}`))).ac!.voltage('out')[0].magnitude;
      expect(Math.abs(spaced - equals)).toBeLessThanOrEqual(1e-12 * Math.abs(equals) + 1e-12);
      expect(Math.abs(spaced - expected)).toBeLessThanOrEqual(1e-6 * Math.abs(expected) + 1e-10);
    }
  });

  it('accepts mixed forms and an optional model', async () => {
    const a = await output(deck('rm m 2 scale=3', '.model rm r'));
    const b = await output(deck('rm m=2 scale 3', '.model rm r'));
    expect(a).toBeCloseTo(b, 12);
  });

  it('preserves TC pair semantics and aliases with mixed forms', async () => {
    const text = (param: string) => `resistor whitespace
V1 in 0 1
R1 in out resistance 1k ${param}
R2 out 0 1k
.temp 37
.op
.end`;
    const spaced = await output(text('tc 1m tc2 2u m=2'));
    const equals = await output(text('tc=1m 2u m=2'));
    expect(Math.abs(spaced - equals)).toBeLessThanOrEqual(1e-12 * Math.abs(equals) + 1e-12);
    expect(spaced).toBeCloseTo(0.6644076805527872, 10);
    expect(() => parse(text('tc 1m 2u m=2'))).toThrow();
  });

  it('rejects missing, malformed and unknown parameter tokens', () => {
    for (const suffix of ['m', 'm bogus', 'm 2 ac', 'm 2 mystery 3', 'm 2 mystery=3']) {
      expect(() => parse(deck(suffix))).toThrow();
    }
  });
});
