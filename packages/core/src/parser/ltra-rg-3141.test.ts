// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

type Case = { r: number; g: number; length: number; reverse: boolean; analysis: string; deck: string; sha256: string; signals: Record<string, number[]> };
const cases: Case[] = JSON.parse(readFileSync(new URL('./ltra-rg-3141-oracle.json', import.meta.url), 'utf8'));
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-10, 1e-6 * Math.abs(expected)));

describe('distributed RG LTRA ngspice-47 oracle', () => {
  it.each(cases)('matches all native signals R=$r G=$g LEN=$length reversed=$reverse $analysis', async test => {
    expect(createHash('sha256').update(test.deck).digest('hex')).toBe(test.sha256);
    const result = await simulate(test.deck);
    const dc = result.dc;
    const sweep = result.dcSweep;
    const volt = (name: string): number[] => dc ? [dc.voltage(name)] : Array.from(sweep!.voltage(name));
    const current = (name: string): number[] => dc ? [dc.current(name)] : Array.from(sweep!.current(name));
    const actual: Record<string, number[]> = {};
    for (const name of ['ref1', 'ref2', 'src', 'in', 'out']) actual[`v(${name})`] = volt(name);
    for (const name of ['vin', 'vref1', 'vref2']) actual[`i(${name})`] = current(name);
    actual['v(o1#i1)'] = current('O1:1');
    actual['v(o1#i2)'] = current('O1:2');
    const errors: number[] = [];
    for (const [name, values] of Object.entries(actual)) {
      const expected = test.signals[name];
      expect(values).toHaveLength(expected.length);
      values.forEach((value, i) => { errors.push(value - expected[i]); close(value, expected[i]); });
      const differences = values.map((value, i) => value - expected[i]);
      console.info('RG signal', test.r, test.g, test.length, test.reverse, test.analysis, name, {
        max: Math.max(...differences.map(Math.abs)),
        rms: Math.sqrt(differences.reduce((sum, e) => sum + e * e, 0) / differences.length),
      });
    }
    const max = Math.max(...errors.map(Math.abs));
    const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
    console.info('RG errors', test.r, test.g, test.length, test.reverse, test.analysis, { samples: errors.length, max, rms });
    const x = test.length * Math.sqrt(test.r * test.g);
    const ch = Math.cosh(x), sh = Math.sinh(x), z = Math.sqrt(test.r / test.g);
    actual['v(in)'].forEach((_, i) => {
      const v1 = actual['v(in)'][i] - actual['v(ref1)'][i];
      const v2 = actual['v(out)'][i] - actual['v(ref2)'][i];
      const i1 = actual['v(o1#i1)'][i], i2 = actual['v(o1#i2)'][i];
      close(v1, ch * v2 - z * sh * i2);
      close(i1, sh / z * v2 - ch * i2);
      close(i1, (actual['v(src)'][i] - actual['v(in)'][i]) / 25);
      close(i2, -v2 / 80);
    });
  });

  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n', '.tf v(out) VIN'])('rejects unsupported RG %s', async analysis => {
    await expect(simulate(cases[0].deck.replace('.op', analysis))).rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });
  it.each(['R=1 G=1 L=1 C=0', 'R=1 G=1 L=0 C=1', 'R=0 G=1 L=0 C=0', 'R=1 G=-1 L=0 C=0'])('rejects unimplemented model %s', async model => {
    await expect(simulate(cases[0].deck.replace('R=10 G=0.01 L=0 C=0', model))).rejects.toThrow(/Unsupported LTRA model/);
  });
});
