import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

type Sample = Record<string, [number, number]>;
type Case = { pmos: boolean; width: number; temp: number; control: boolean; deck: string; sha256: string; samples: Sample[] };
const reference = JSON.parse(readFileSync(new URL('./bsim3v3-acm2-ac-3257.json', import.meta.url), 'utf8')) as { engine: string; cases: Case[] };
const signals = [['v(in)', 'in', 1e-4], ['v(out)', 'out', 1e-4], ['v(source)', 'source', 1e-4], ['v(bulk)', 'bulk', 1e-4], ['i(vdd)', 'vdd', 1e-10], ['i(vin)', 'vin', 1e-10], ['i(vb)', 'vb', 1e-10]] as const;
const complex = (v: { magnitude: number; phase: number }) => [v.magnitude * Math.cos(v.phase * Math.PI / 180), v.magnitude * Math.sin(v.phase * Math.PI / 180)];

describe('BSIM3 ACM2 quasi-static AC', () => {
  it.each(reference.cases)('matches ngspice pmos=$pmos W=$width temperature=$temp control=$control', async c => {
    expect(reference.engine).toBe('ngspice-47');
    expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
    const ac = (await simulate(c.deck)).ac!;
    expect(ac.frequencies).toHaveLength(c.samples.length);
    for (const [signal, name, floor] of signals) {
      const actual = signal.startsWith('v(') ? ac.voltage(name) : ac.current(name);
      for (let part = 0; part < 2; part++) {
        const peak = Math.max(floor, ...c.samples.map(s => Math.abs(s[signal][part])));
        const errors = actual.map((v, i) => {
          expect(ac.frequencies[i] / c.samples[i].frequency[0]).toBeCloseTo(1, 10);
          return Math.abs(complex(v)[part] - c.samples[i][signal][part]) / peak;
        });
        expect(errors.every(Number.isFinite)).toBe(true);
        const max = Math.max(...errors);
        const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
        console.log(JSON.stringify({ pmos: c.pmos, width: c.width, temp: c.temp, control: c.control, signal, part, max, rms }));
        expect(max, `${signal} part ${part}`).toBeLessThanOrEqual(0.01);
      }
    }
    for (let i = 0; i < ac.frequencies.length; i++) {
      const a = complex(ac.current('vdd')[i]);
      const b = complex(ac.current('vin')[i]);
      const bulk = complex(ac.current('vb')[i]);
      const ground = complex(ac.voltage(c.pmos ? 'out' : 'source')[i]);
      for (let p = 0; p < 2; p++) expect(Math.abs(a[p] + b[p] + bulk[p] + ground[p] / (c.pmos ? 2000 : 150))).toBeLessThan(1e-9);
    }
  });
  it('accepts ACM=12 quasi-static AC without series resistance', async () => {
    const deck = reference.cases[0].deck.replace('ACM=2 ', 'ACM=12 ').replace('RDC=30 RSC=20', '');
    expect((await simulate(deck)).ac!.frequencies.length).toBeGreaterThan(0);
  });
  it.each(['NQSMOD=1 ACNQSMOD=0', 'NQSMOD=0 ACNQSMOD=1'])('rejects ACM2 NQS %s', async mode => {
    await expect(simulate(reference.cases[0].deck.replace('NQSMOD=0 ACNQSMOD=0', mode))).rejects.toThrow();
  });
  it('retains the noise guard', async () => {
    const deck = reference.cases[0].deck.replace('.ac dec 5 1e6 1e11', '.noise v(out) VIN dec 5 1e6 1e11');
    await expect(simulate(deck)).rejects.toThrow(/ACM/);
  });
  it('retains the transient guard', async () => {
    await expect(simulate(reference.cases[0].deck.replace('.ac dec 5 1e6 1e11', '.tran 1n 10n'))).rejects.toThrow(/ACM/);
  });
  it.each(['3.2', '3.2.2'])('retains the VERSION=%s guard', async version => {
    await expect(simulate(reference.cases[0].deck.replace('VERSION=3.3.0', `VERSION=${version}`))).rejects.toThrow(/ACM/);
  });
  it('retains the pole-zero guard', async () => {
    const deck = reference.cases[0].deck.replace('.ac dec 5 1e6 1e11', '.pz in 0 out 0 cur pz');
    await expect(simulate(deck)).rejects.toThrow(/ACM/);
  });
});