import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse, parseTitleless } from './index.js';
import { ParseError } from '../errors.js';
import { parseNumber } from './tokenizer.js';

// Self-authored MIT deck, also run with ngspice-47.
const deck = `Native transient literals
V1 in 0 DC 1
R1 in 0 1k
.tran 1m5 3m5
.print tran v(in)
.end`;

describe('.tran native numeric literals', () => {
  it('parses timing fields with native suffix semantics', () => {
    expect(parse(deck).compile().analyses[0]).toMatchObject({
      type: 'tran', timestep: 0.001, stopTime: 0.003,
    });
  });

  it('handles optional fields, signs, UIC and trace suffixes', () => {
    expect(parseTitleless('.tran +1m5 8m5 -2m2 +3u5 UIC trace rejected').compile().analyses[0])
      .toEqual({ type: 'tran', timestep: 0.001, stopTime: 0.008, startTime: -0.002, maxTimestep: 3e-6, useInitialConditions: true });
    expect(parseTitleless('.tran 1n 2u trace all').compile().analyses[0])
      .toEqual({ type: 'tran', timestep: 1e-9, stopTime: 2e-6 });
  });

  it('accepts ordinary suffixes, exponents, and resolved parameters', () => {
    expect(parseTitleless('.param step=2u end=4m\n.tran {step} {end} 1e-3 5e-4').compile().analyses[0])
      .toEqual({ type: 'tran', timestep: 2e-6, stopTime: 0.004, startTime: 0.001, maxTimestep: 0.0005 });
  });

  it('retains the generic RKM parser', () => {
    expect(parseNumber('1m5')).toBe(0.0015);
  });

  it.each(['.tran nope 1m', '.tran 1m nope', '.tran 1m 2m nope', '.tran 1m 2m 0 nope'])
  ('reports invalid numeric fields using the existing parse error', directive => {
    expect(() => parseTitleless(directive)).toThrow(ParseError);
  });

  it('preserves existing nonfinite numeric and invalid-word behavior', () => {
    expect(parseTitleless('.tran 1e999 2m').compile().analyses[0]).toMatchObject({ timestep: parseNumber('1e999') });
    expect(() => parseTitleless('.tran NaN 2m')).toThrow(ParseError);
    expect(() => parseTitleless('.tran Infinity 2m')).toThrow(ParseError);
  });

  it('simulates through the native stop time', async () => {
    const tran = (await simulate(deck)).transient!;
    expect(tran.time.at(-1)).toBeCloseTo(0.003, 12);
    expect(tran.voltage('in').at(-1)).toBeCloseTo(1, 12);
  });
});
