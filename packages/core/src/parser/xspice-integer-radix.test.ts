import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { parse } from './index.js';

// Self-authored MIT probe. Oracle: ngspice-47, ngspice -b <deck>, eprint q.
// MIFget_integer: https://github.com/ngspice/ngspice/blob/ngspice-47/src/xspice/mif/mifgetvalue.c
const deck = (value: string) => `radix probe
vclk in 0 pulse(0 1 1n 1p 1p 5n 10n)
aadc [in] [clk] adc
.model adc adc_bridge(in_low=0.1 in_high=0.9)
adiv clk q div
.model div d_fdiv(div_factor=${value} high_cycles=1)
.tran 0.1n 85n
.control
run
eprint q
.endc
.end`;

const reference = [0, 3.001e-9, 13.01e-9, 43.001e-9, 53.001e-9, 83.001e-9];

describe('XSPICE integer literals', () => {
  it.each(['0x4', '04'])('simulates %s as decimal 4 with ngspice-47 event timing', async value => {
    expect(() => parse(deck(value))).not.toThrow();
    const actual = (await simulate(deck(value))).transient!.digital('q');
    const decimal = (await simulate(deck('4'))).transient!.digital('q');
    expect(actual).toEqual(decimal);
    expect(actual.map(event => event.state)).toEqual(['0', '1', '0', '1', '0', '1']);
    expect(actual.map(event => event.time)).toHaveLength(reference.length);
    actual.forEach((event, i) => expect(Math.abs(event.time - reference[i])).toBeLessThanOrEqual(1e-12));
  });

  it.each(['010', '0x8', '08'])('simulates %s as decimal 8', async value => {
    const actual = (await simulate(deck(value))).transient!.digital('q');
    const decimal = (await simulate(deck('8'))).transient!.digital('q');
    expect(actual).toEqual(decimal);
    expect(actual.map(event => event.state)).toEqual(['0', '1', '0', '1']);
    [0, 3.001e-9, 13.01e-9, 83.001e-9].forEach((time, i) =>
      expect(Math.abs(actual[i].time - time)).toBeLessThanOrEqual(1e-12));
  });

  it.each(['+0x4', '3.5', '4.4'])('preserves native integer rounding and sign for %s', async value => {
    expect((await simulate(deck(value))).transient!.digital('q'))
      .toEqual((await simulate(deck('4'))).transient!.digital('q'));
  });

  it('accepts a negative hex initial count like decimal -1', async () => {
    const withCount = (value: string) => deck('4').replace('high_cycles=1', `high_cycles=1 i_count=${value}`);
    expect((await simulate(withCount('-0x1'))).transient!.digital('q'))
      .toEqual((await simulate(withCount('-1'))).transient!.digital('q'));
  });

  it.each(['0xg', '0x80000000', '020000000000'])('rejects invalid or overflowing %s with source context', value => {
    try {
      parse(deck(value));
      expect.fail('expected a parse error');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect(error).toMatchObject({ line: 6 });
      expect(String(error)).toContain('model: div');
      expect(String(error)).toContain(value);
    }
  });
});
