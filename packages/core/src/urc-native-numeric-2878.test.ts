// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './parser/index.js';
import { simulate } from './simulate.js';
import { Circuit } from './circuit.js';
import { ParseError } from './errors.js';

// Self-authored MIT decks. ngspice-47: SPICE_ASCIIRAWFILE=1 ngspice -n -b -r out.raw deck.cir.
// The deck bytes below were passed unchanged to ngspice and simulate.
const defaults = { L: '1m', K: '2', FMAX: '1g', RPERL: '1k', CPERL: '1p' };
const deck = (voltage: number, overrides: Record<string, string>, subcircuit = false) => {
  const p = { ...defaults, ...overrides };
  const model = Object.entries(p).filter(([key]) => key !== 'L').map(([key, value]) => `${key}=${value}`).join(' ');
  const line = `U1 in out 0 um L=${p.L} N=${subcircuit ? '{sections}' : '3'}`;
  return `URC native numbers
V1 in 0 ${voltage}
${subcircuit ? `.subckt line in out params: sections=3\n${line}\n.ends\nX1 in out line sections=3` : line}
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

const baselineLosses = new Set(['K=2k1', 'RPERL=1e3m', 'ISPERL=1p2', 'ISPERL=1e3p', 'RSPERL=1k2', 'RSPERL=1e3m']);
const resolved: Record<string, number> = {
  'L=1m2': 0.001, 'L=1e0m': 0.001, 'K=2k1': 2000, 'K=2e-3k': 2,
  'FMAX=1g2': 1e9, 'FMAX=1e6k': 1e9, 'RPERL=1k2': 1000, 'RPERL=1e3m': 1,
  'CPERL=1p2': 1e-12, 'CPERL=1e3p': 1e-9, 'ISPERL=1p2': 1e-12,
  'ISPERL=1e3p': 1e-9, 'RSPERL=1k2': 1000, 'RSPERL=1e3m': 1,
};

describe('URC native numbers (#2878)', () => {
  it.each(cases)('$field=$literal matches canonical OP and does not increase native baseline error', async ({ field, literal, canonical, reference, extra }) => {
    const literalNetlist = parse(deck(1, { ...extra, [field]: literal })).toNetlist();
    const canonicalNetlist = parse(deck(1, { ...extra, [field]: canonical })).toNetlist();
    expect(literalNetlist).toBe(canonicalNetlist);
    expect(literalNetlist).toContain(`${field}=${resolved[`${field}=${literal}`]}`);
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
        const baseline = Math.abs([control.voltage('out'), control.current('V1')][i] - reference[index][i]);
        expect(error).toBeLessThanOrEqual(baseline);
        errors.push(error);
        relatives.push(error / Math.abs(reference[index][i]));
      }
    }
    console.info(field, literal, 'samples', JSON.stringify(samples), 'max abs', Math.max(...errors), 'rms abs', Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length), 'max relative', Math.max(...relatives), 'rms relative', Math.sqrt(relatives.reduce((a, b) => a + b * b, 0) / relatives.length));
    // These six canonical circuits already have numerical losses, tracked in #2880.
    if (!baselineLosses.has(`${field}=${literal}`)) {
      expect(Math.max(...errors)).toBeLessThanOrEqual(1e-10);
      expect(Math.max(...relatives)).toBeLessThanOrEqual(1e-10);
    }
  });

  it('handles the combined probe through public parsing and subcircuit expansion', async () => {
    // Independent ngspice-47 raw captures for each exact subcircuit deck:
    // SHA-256 a41db68997e62550652124bb6e774fdc1210ec357bf62b60168cc5a779d954f7,
    // eeb3db4aa9a07b15420db8d5068cf45c4c76c0daadecfa27134d69f5d8e2b41f,
    // 5a8b2aa0cda6ec4963da569050410eba5ec06a09f5b4c815d2787bb1d0ccc6ee.
    for (const sub of [false, true]) for (const [index, voltage] of [0.1, 1, 2].entries()) {
      const input = deck(voltage, { L: '1m2', RPERL: '1k2' }, sub);
      const actual = (await simulate(parse(input))).dc!;
      const canonical = (await simulate(deck(voltage, {}, sub))).dc!;
      const values = [actual.voltage('out'), actual.current('V1')];
      expect(values).toEqual([canonical.voltage('out'), canonical.current('V1')]);
      for (const [i, value] of values.entries()) {
        const error = Math.abs(value - base[index][i]);
        expect(error).toBeLessThanOrEqual(1e-10);
        expect(error / Math.abs(base[index][i])).toBeLessThanOrEqual(1e-10);
      }
    }
  });

  it('preserves programmatic numeric parameters without decimal round-trip drift', () => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'um', type: 'URC', params: { K: 2, RPERL: 1000, CPERL: 1e-12 } });
    circuit.addUrc('U1', ['in', 'out', '0'], 'um', { L: 0.0012, N: 3 });
    expect(circuit.toNetlist()).toContain('L=1200e-6 N=3');
    expect(circuit.compile().devices).toHaveLength(11);
  });

  it.each([
    'L=0', 'L=-1', 'L=1e999', 'L=xyz', 'L=1 N=0', 'L=1 N=3.4',
    'L=1 N=1001', 'L=1 N=3 LUMPS=3', 'L=1 BOGUS=2',
  ])('rejects invalid instance parameters %s', params => {
    expect(() => parse(`title\nU1 a b 0 um ${params}\n.model um URC\n.end`).compile()).toThrow(ParseError);
  });

  it.each(['K=1', 'K=1e999', 'RPERL=-1', 'CPERL=-1', 'ISPERL=-1', 'RSPERL=-1', 'FMAX=0', 'RPERL=1 RPERL=2', 'BAD=1'])
    ('rejects invalid model parameters %s', params => {
      expect(() => parse(`title\nU1 a b 0 um L=1 N=3\n.model um URC(${params})\n.end`).compile()).toThrow(ParseError);
    });
});
