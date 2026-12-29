// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

type Case = { deck: string; sha256: string; signals: Record<string, number[][]> };
const cases: Case[] = JSON.parse(readFileSync(new URL('./ltra-rg-ac-3154-oracle.json', import.meta.url), 'utf8'));

describe('distributed RG AC ngspice-47', () => {
  it.each(cases)('matches all native complex port signals', async test => {
    expect(createHash('sha256').update(test.deck).digest('hex')).toBe(test.sha256);
    const ac = (await simulate(test.deck)).ac!;
    const signals = {
      'v(ref1)': ac.voltage('ref1'), 'v(ref2)': ac.voltage('ref2'),
      'v(src)': ac.voltage('src'), 'v(in)': ac.voltage('in'), 'v(out)': ac.voltage('out'),
      'v(o1#i1)': ac.current('O1:1'), 'v(o1#i2)': ac.current('O1:2'),
      'i(vin)': ac.current('vin'), 'i(vref1)': ac.current('vref1'), 'i(vref2)': ac.current('vref2'),
    };
    const errors: number[] = [];
    for (const [name, values] of Object.entries(signals)) {
      expect(values).toHaveLength(3);
      values.forEach(({ magnitude, phase }, index) => {
        const actual = [magnitude * Math.cos(phase * Math.PI / 180), magnitude * Math.sin(phase * Math.PI / 180)];
        actual.forEach((value, component) => {
          const reference = test.signals[name][index][component];
          const error = Math.abs(value - reference);
          errors.push(error);
          expect(error, `${name}[${index}][${component}]`).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(reference));
        });
      });
    }
    expect(ac.frequencies).toEqual([1000, 2000, 3000]);
    console.info('RG AC errors', { samples: errors.length, max: Math.max(...errors), rms: Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length) });
  });

  it('uses the distributed hyperbolic transfer rather than a series resistor', async () => {
    const ac = (await simulate(cases[0].deck)).ac!;
    const expected = 1 / (Math.cosh(2) + Math.sinh(2));
    for (let i = 0; i < 3; i++) {
      const ratio = ac.voltage('out')[i].magnitude / ac.voltage('in')[i].magnitude;
      expect(Math.abs(ratio - expected)).toBeLessThanOrEqual(1e-12 + 1e-6 * expected);
      expect(Math.abs(ratio - 100 / 300)).toBeGreaterThan(0.1);
    }
  });
});
