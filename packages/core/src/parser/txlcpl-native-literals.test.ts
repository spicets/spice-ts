// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { readFileSync } from 'node:fs';
import { parseCplModelCard } from './transmission-line-parser.js';

const deck = (kind: 'txl' | 'cpl', length: string) => `Native transmission line
V1 in 0 1
${kind === 'txl' ? 'Y1 in 0 out 0 tl' : 'P1 in 0 out 0 tl'} ${length}
R1 out 0 50
.model tl ${kind} R=1 L=1u G=0 C=1n length=1
.op
.end`;

describe('TXL and CPL native numeric literals', () => {
  it.each([['txl', 'len=1m5'], ['txl', 'len 1m5'], ['cpl', 'len=1m5'], ['cpl', 'len 1m5'], ['cpl', 'length=1m5'], ['cpl', 'length 1m5']] as const)(
    'compiles %s instance with %s as 0.001', (kind, literal) => {
      const device = parse(deck(kind, literal)).compile().devices.find(d => d.name.toUpperCase() === `${kind === 'txl' ? 'Y' : 'P'}1`);
      expect(device).toMatchObject(kind === 'txl' ? { dcResistance: 0.001 } : { length: 0.001 });
    },
  );
  it('reads CPL model numeric matrices and length as native numbers', () => {
    const model = parse(deck('cpl', 'len=1m').replace('R=1 L=1u G=0 C=1n length=1', 'R=1k5 L=1e2u G=0 C=1n5 length=1m5'))
      .compile().models.get('tl');
    expect(model?.params).toMatchObject({ 'R[0]': 1000, 'L[0]': 0.0001, 'C[0]': 1e-9, LENGTH: 0.001 });
  });

  it.each([
    ['1k5ohm', 1000], ['1e2u', 0.0001], ['1n5farad', 1e-9],
    ['1m5meter', 0.001], ['250n', 250 * 1e-9], ['1mil5', 25.4 * 1e-6],
  ])('reads %s in each CPL numeric field', (literal, expected) => {
    const model = parseCplModelCard(['.model', 'tl', 'cpl', `R=${literal}`, `L=${literal}`, `C=${literal}`, `length=${literal}`], 1);
    for (const key of ['R[0]', 'L[0]', 'C[0]', 'LENGTH']) expect(model.params[key]).toBe(expected);
  });

  it.each(['', 'abc', '1e+', '1+2', '1e999'])('rejects invalid or nonfinite instance length %s', literal => {
    expect(() => parse(deck('cpl', `len=${literal}`)).compile()).toThrow();
  });

  it('parses every matrix entry with native semantics and rejects malformed model numbers', () => {
    const model = parseCplModelCard(['.model', 'tl', 'cpl', 'R=1k5', '2m5', '3u5'], 1);
    expect(model.params).toMatchObject({ 'R[0]': 1000, 'R[1]': 0.002, 'R[2]': 0.000003 });
    expect(() => parseCplModelCard(['.model', 'tl', 'cpl', 'C=1+2'], 1)).toThrow('Invalid CPL model value');
  });

  it('does not alter resistor embedded RKM values', () => {
    const circuit = parse('RKM regression\nR1 in 0 1k5\n.end').compile();
    expect(circuit.devices[0]).toMatchObject({ resistance: 1500 });
  });

  it('matches full-precision ngspice-47 operating point on the identical deck', async () => {
    const netlist = readFileSync(new URL('../../../../benchmarks/txlcpl-native-literals/cpl-op.cir', import.meta.url), 'utf8');
    const dc = (await simulate(netlist)).dc!;
    const measured = [dc.voltage('source'), dc.voltage('in'), dc.voltage('out'), dc.current('V1')];
    const reference = [1, 0.5049504950445051, 0.4950495049454951, -0.0099009900991099];
    const errors = measured.map((value, i) => Math.abs(value - reference[i]));
    const max = Math.max(...errors);
    const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
    console.info('CPL OP matched/max/rms:', errors.length, max, rms, 'actual:', measured);
    expect(max).toBeLessThanOrEqual(1e-8);
  });
});
