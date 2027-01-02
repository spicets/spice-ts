import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from './simulate.js';

type Case = { m: string; resistance: number; deck: string; sha256: string; op: number[][]; ac: number[][] };
const cases: Case[] = JSON.parse(readFileSync(new URL('./hfeta-m-ac-3294-oracle.json', import.meta.url), 'utf8'));
const complex = (v: { magnitude: number; phase: number }) => [v.magnitude * Math.cos(v.phase * Math.PI / 180), v.magnitude * Math.sin(v.phase * Math.PI / 180)];
const stats = (xs: number[]) => ({ count: xs.length, max: Math.max(...xs), rms: Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / xs.length) });

it('matches repeated ngspice-47 NHFET OP and complex AC vectors for instance M', async () => {
  const errors: Record<string, number[]> = { voltage: [], current: [] };
  const relative: Record<string, number[]> = { voltage: [], current: [] };
  const kcl: number[] = [], nativeKcl: number[] = [], losses: string[] = [];
  for (const c of cases) {
    expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
    const result = await simulate(c.deck);
    const dc = result.dc!, ac = result.ac!;
    const dcValues = [dc.voltage('d'), dc.voltage('g'), dc.voltage('s'), dc.voltage('supply'), dc.current('VD'), dc.current('VG'), dc.current('VS')];
    const vectors = [ac.voltage('d'), ac.voltage('g'), ac.voltage('s'), ac.voltage('supply'), ac.current('VD'), ac.current('VG'), ac.current('VS')];
    expect(ac.frequencies).toHaveLength(c.ac.length);
    const compare = (value: number, expected: number, index: number, label: string) => {
      const kind = index < 4 ? 'voltage' : 'current';
      const error = Math.abs(value - expected);
      errors[kind].push(error);
      relative[kind].push(error / Math.max(Math.abs(expected), 1e-30));
      if (!Number.isFinite(value) || error > (index < 4 ? 1e-8 : 1e-12) + 1e-5 * Math.abs(expected)) losses.push(`${label}: ${value} vs ${expected}, error ${error}`);
    };
    dcValues.forEach((value, j) => compare(value, c.op[0][j + 1], j, `${c.m}/${c.resistance}/op/${j}`));
    kcl.push(Math.abs(dcValues[4] + dcValues[5] + dcValues[6]));
    nativeKcl.push(Math.abs(c.op[0][5] + c.op[0][6] + c.op[0][7]));
    c.ac.forEach((row, i) => {
      expect(ac.frequencies[i]).toBeCloseTo(row[0], 5);
      vectors.forEach((vector, j) => complex(vector[i]).forEach((value, part) => compare(value, row[1 + j * 2 + part], j, `${c.m}/${c.resistance}/ac/${i}/${j}/${part}`)));
      for (let part = 0; part < 2; part++) {
        kcl.push(Math.abs(vectors.slice(4).reduce((sum, vector) => sum + complex(vector[i])[part], 0)));
        nativeKcl.push(Math.abs(row[9 + part] + row[11 + part] + row[13 + part]));
      }
    });
  }
  console.info(JSON.stringify({ voltage: stats(errors.voltage), current: stats(errors.current), relativeVoltage: stats(relative.voltage), relativeCurrent: stats(relative.current), kcl: stats(kcl), nativeKcl: stats(nativeKcl), losses }));
  expect(Math.max(...kcl)).toBeLessThan(1e-12);
  expect(Math.max(...nativeKcl)).toBeLessThan(1e-12);
  expect(losses).toEqual([]);
});

it.each(['0', '-1', '1e999'])('reports invalid AC instance M=%s with a structured error', async m => {
  await expect(simulate(cases[0].deck.replace(' m=1\n', ` m=${m}\n`))).rejects.toMatchObject({ name: 'ParseError', message: expect.stringMatching(/M.*(finite|Invalid)/i) });
});

it('continues to reject PHFET', async () => {
  await expect(simulate(cases[0].deck.replace('NHFET', 'PHFET'))).rejects.toThrow(/PHFET/i);
});

it('preserves omitted and explicit M=1 AC bit-for-bit', async () => {
  const deck = cases[0].deck;
  const explicit = await simulate(deck);
  const omitted = await simulate(deck.replace(' m=1\n', '\n'));
  expect(omitted.ac!.voltage('d')).toEqual(explicit.ac!.voltage('d'));
  for (const name of ['VD', 'VG', 'VS']) expect(omitted.ac!.current(name)).toEqual(explicit.ac!.current(name));
});
