import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT decks. ngspice-47 -b, with .control: set numdgt=15,
// ac lin 1 1k 1k, print v(out). Identical device lines are tested below.
const deck = (kind: 'C' | 'L', parameters: string): string => `thermal pair
V1 in 0 AC 1
R1 in out 1k
${kind}1 out 0 ${kind === 'C' ? '1u' : '100m'} ${parameters}
.ac lin 1 1k 1k
.end`;
const cases = [
  ['TEMP 47 TC1 0.01', 'TEMP=47 TC1=0.01', [0.01728640701777323, -0.130336438305599], [0.362443814473673, 0.4807060388880576]],
  ['TEMP 27 TC1 0.01', 'TEMP=27 TC1=0.01', [0.02470452303185765, -0.155223096134648], [0.2830431996751022, 0.4504772433683886]],
  ['TEMP 77 TC1 0.005 TC2 0.00001', 'TEMP=77 TC1=0.005 TC2=0.00001', [0.01534281150636094, -0.122912202980181], [0.3909016640851272, 0.4879524086431028]],
] as const;

function components(p: { magnitude: number; phase: number }): number[] {
  return [p.magnitude * Math.cos(p.phase * Math.PI / 180), p.magnitude * Math.sin(p.phase * Math.PI / 180)];
}

describe('passive thermal keyword pairs', () => {
  it.each(['C', 'L'] as const)('%s matches ngspice AC in three thermal settings', async kind => {
    const values: number[] = [];
    for (const [spaced, assigned, c, l] of cases) {
      const a = components((await simulate(deck(kind, spaced))).ac!.voltage('out')[0]);
      const b = components((await simulate(deck(kind, assigned))).ac!.voltage('out')[0]);
      const reference = kind === 'C' ? c : l;
      for (let i = 0; i < 2; i++) {
        expect(Math.abs(a[i] - reference[i])).toBeLessThanOrEqual(1e-6 * Math.abs(reference[i]) + 1e-10);
        expect(Math.abs(a[i] - b[i])).toBeLessThanOrEqual(1e-12);
      }
      values.push(a[0]);
    }
    expect(Math.abs(values[0] - values[1])).toBeGreaterThan(1e-3);
  });

  it.each(['C', 'L'] as const)('%s supports mixed scalar, M and IC pairs with last assignment', async kind => {
    const a = 'TEMP 47 DTEMP 10 TC1 0.01 TC2 0.0001 SCALE 2 M 2 IC 0.7 TEMP=77 TC1 0.005';
    const b = 'TEMP=47 DTEMP=10 TC1=0.01 TC2=0.0001 SCALE=2 M=2 IC=0.7 TEMP=77 TC1=0.005';
    const actual = (await simulate(deck(kind, a))).ac!.voltage('out');
    expect(actual).toEqual((await simulate(deck(kind, b))).ac!.voltage('out'));
    const reference = kind === 'C' ? [0.0007031245987898636, -0.0265071728893981] : [0.4704131465559456, 0.4991238504652729];
    components(actual[0]).forEach((value, i) => {
      expect(Math.abs(value - reference[i])).toBeLessThanOrEqual(1e-6 * Math.abs(reference[i]) + 1e-10);
    });
  });

  it('accepts capacitor geometry pairs', async () => {
    expect((await simulate(deck('C', 'L 2u W 3u'))).ac!.voltage('out'))
      .toEqual((await simulate(deck('C', 'L=2u W=3u'))).ac!.voltage('out'));
  });

  it('rejects native-invalid inductor width', () => {
    expect(() => parse(deck('L', 'W 3u'))).toThrow();
  });

  it.each(['C', 'L'] as const)('%s reports malformed subcircuit thermal values at the original source line', async kind => {
    const line = `${kind}1 a b 1u MOD TEMP bogus`;
    const source = `bad thermal value\n.subckt x a b\n${line}\n.ends\nX1 a 0 x\n.model MOD ${kind}\n.end`;
    await expect(simulate(source)).rejects.toMatchObject({ line: 3, context: line });
  });

  it.each(['C', 'L'] as const)('%s retains model names and rejects missing or malformed values with context', kind => {
    const source = `model name\n${kind}1 out 0 1u TEMP\n.model TEMP ${kind}\n.end`;
    expect(parse(source).toNetlist()).toMatch(/TEMP/i);
    const line = `${kind}1 out 0 1u MOD TEMP`;
    expect(() => parse(`bad value\n${line}\n.model MOD ${kind}\n.end`)).toThrow(expect.objectContaining({ line: 2, context: line }));
    expect(() => parse(deck(kind, 'MOD TEMP bogus'))).toThrow();
  });
});
