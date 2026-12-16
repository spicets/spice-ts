import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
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
});
