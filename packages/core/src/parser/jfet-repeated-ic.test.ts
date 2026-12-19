// SPDX-License-Identifier: MIT
// Self-authored decks. Reference: ngspice-47, ngspice -b, .tran 0.1u 1u uic.
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (fields: string) => `JFET repeated IC
V1 v 0 5
R1 v d 1k
RG g 0 10k
J1 d g 0 JM ${fields}
.model JM NJF CGS=1n CGD=0.5n
.tran 0.1u 1u uic
.end`;

describe('repeated JFET IC', () => {
  it.each([
    ['IC=1,-0.5 IC=2,-1', 'IC=2,-1', 'IC=1,-0.5', [2.001583416382636, -0.999576000325711]],
    ['IC 2,-1 IC=1,-0.5', 'IC=1,-0.5', 'IC=2,-1', [1.001672445379307, -0.499528752857431]],
  ])('uses the final vector for %s', async (fields, final, first, oracle) => {
    expect(parse(deck(fields)).toNetlist()).toContain(final);
    const actual = (await simulate(deck(fields))).transient!;
    const baseline = (await simulate(deck(final))).transient!;
    const earlier = (await simulate(deck(first))).transient!;
    expect(Array.from(actual.time)).toEqual(Array.from(baseline.time));
    for (const [j, node] of ['d', 'g'].entries()) {
      const a = actual.voltage(node), b = baseline.voltage(node);
      expect(Array.from(a)).toEqual(Array.from(b));
      expect(Math.abs(a[0] - earlier.voltage(node)[0])).toBeGreaterThan(0.1);
      const i = Array.from(actual.time).findIndex(t => t >= 1e-10);
      expect(i).toBeGreaterThanOrEqual(0);
      const value = i === 0 ? a[0] : a[i - 1] + (1e-10 - actual.time[i - 1]) / (actual.time[i] - actual.time[i - 1]) * (a[i] - a[i - 1]);
      expect(Math.abs(value - oracle[j])).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(oracle[j]));
    }
  });
});
