// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';

// Self-authored MIT decks. ngspice-47: SPICE_ASCIIRAWFILE=1 ngspice -n -b -r out.raw deck.cir.
// The deck bytes below were passed unchanged to ngspice and simulate.
const defaults = { L: '1m', K: '2', FMAX: '1g', RPERL: '1k', CPERL: '1p' };
const deck = (voltage: number, overrides: Record<string, string>, subcircuit = false) => {
  const p = { ...defaults, ...overrides };
  const model = Object.entries(p).filter(([key]) => key !== 'L').map(([key, value]) => `${key}=${value}`).join(' ');
  const line = `U1 in out 0 um L=${p.L} N=3`;
  return `URC native numbers
V1 in 0 ${voltage}
${subcircuit ? `.subckt line in out params: dummy=1\n${line}\n.ends\nX1 in out line dummy=2` : line}
.model um URC(${model})
R1 out 0 1k
.op
.end
`;
};

type Pair = readonly [number, number];
const base: readonly Pair[] = [
  [0.099900099900099903, -9.9900099900240846e-5],
  [0.99900099900099892, -0.0009990009990010762],
  [1.9980019980019981, -0.001998001998002152],
];
const cases: { field: string; literal: string; canonical: string; reference: readonly Pair[]; extra?: Record<string, string> }[] = [
  { field: 'L', literal: '1m2', canonical: '1m', reference: base },
  { field: 'L', literal: '1e0m', canonical: '1m', reference: base },
  { field: 'K', literal: '2k1', canonical: '2000', reference: [
    [0.099900099791176061, -9.9900386023865639e-5], [0.99900099791176045, -0.00099900364875793457], [1.9980019958235209, -0.0019980072975158691],
  ] },
  { field: 'K', literal: '2e-3k', canonical: '2', reference: base },
  { field: 'FMAX', literal: '1g2', canonical: '1g', reference: base },
  { field: 'FMAX', literal: '1e6k', canonical: '1g', reference: base },
  { field: 'RPERL', literal: '1k2', canonical: '1k', reference: base },
  { field: 'RPERL', literal: '1e3m', canonical: '1', reference: [
    [0.099999900000100034, -9.9999900053671095e-5], [0.99999900000100017, -0.00099999899975955486], [1.9999980000019999, -0.0019999979995191102],
  ] },
  { field: 'CPERL', literal: '1p2', canonical: '1p', reference: base },
  { field: 'CPERL', literal: '1e3p', canonical: '1n', reference: base },
  { field: 'ISPERL', literal: '1p2', canonical: '1p', reference: [
    [0.099900099899827108, -9.9900100446387308e-5], [0.84049449784349728, -0.87355640472265472], [0.84682879126900101, -13.73001638150831],
  ] },
  { field: 'ISPERL', literal: '1e3p', canonical: '1n', reference: [
    [0.099900099876551199, -9.9900147046805277e-5], [0.66552278175010116, -2.849171349336955], [0.66843605415168839, -16.16974387273547],
  ] },
  { field: 'RSPERL', literal: '1k2', canonical: '1k', extra: { ISPERL: '1n' }, reference: [
    [0.099900099876551227, -9.9900147046416699e-5], [0.78936751071395528, -0.49963388384694901], [1.133869258646452, -2.093227368812538],
  ] },
  { field: 'RSPERL', literal: '1e3m', canonical: '1', extra: { ISPERL: '1n' }, reference: [
    [0.099900099876544399, -9.9900147057879751e-5], [0.66606145744005241, -2.7704179040696149], [0.67033807009381485, -15.575825385553861],
  ] },
];

describe('URC native numbers (#2878)', () => {
  it.each(cases)('$field=$literal matches canonical and ngspice OP', async ({ field, literal, canonical, reference, extra }) => {
    const errors: number[] = [];
    const relatives: number[] = [];
    const samples: number[][] = [];
    for (const [index, voltage] of [0.1, 1, 2].entries()) {
      const actual = (await simulate(deck(voltage, { ...extra, [field]: literal }))).dc!;
      const control = (await simulate(deck(voltage, { ...extra, [field]: canonical }))).dc!;
      const values = [actual.voltage('out'), actual.current('V1')];
      expect(values).toEqual([control.voltage('out'), control.current('V1')]);
      samples.push(values);
      for (const [i, value] of values.entries()) {
        const error = Math.abs(value - reference[index][i]);
        errors.push(error);
        relatives.push(error / Math.abs(reference[index][i]));
      }
    }
    console.info(field, literal, 'samples', JSON.stringify(samples), 'max abs', Math.max(...errors), 'rms abs', Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length), 'max relative', Math.max(...relatives), 'rms relative', Math.sqrt(relatives.reduce((a, b) => a + b * b, 0) / relatives.length));
    expect(Math.max(...errors)).toBeLessThanOrEqual(1e-10);
    expect(Math.max(...relatives)).toBeLessThanOrEqual(1e-10);
  });

  it('handles the combined probe through public parsing and subcircuit expansion', async () => {
    for (const sub of [false, true]) for (const voltage of [0.1, 1, 2]) {
      const input = deck(voltage, { L: '1m2', RPERL: '1k2' }, sub);
      const actual = (await simulate(parse(input))).dc!;
      const canonical = (await simulate(deck(voltage, {}, sub))).dc!;
      expect(actual.voltage('out')).toBe(canonical.voltage('out'));
      expect(actual.current('V1')).toBe(canonical.current('V1'));
    }
  });
});
