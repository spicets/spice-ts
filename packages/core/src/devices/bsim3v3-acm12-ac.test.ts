import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

type Sample = Record<string, [number, number]>;
type Case = { pmos: boolean; bias: number; calc: number; explicit: boolean; multiplier: number; temp: number; deck: string; sha256: string; samples: Sample[]; op: Record<string, number> };
const reference = JSON.parse(readFileSync(new URL('./bsim3v3-acm12-ac-3266.json', import.meta.url), 'utf8')) as { engine: string; cases: Case[] };
const signals = [['v(in)', 'in', 1e-4], ['v(out)', 'out', 1e-4], ['v(source)', 'source', 1e-4], ['v(bulk)', 'bulk', 1e-4], ['i(vdd)', 'vdd', 1e-10], ['i(vin)', 'vin', 1e-10], ['i(vb)', 'vb', 1e-10]] as const;
const complex = (v: { magnitude: number; phase: number }) => [v.magnitude * Math.cos(v.phase * Math.PI / 180), v.magnitude * Math.sin(v.phase * Math.PI / 180)];

describe('BSIM3 ACM12 quasi-static AC', () => {
  it.each(reference.cases)('matches ngspice pmos=$pmos bias=$bias CALCACM=$calc explicit=$explicit M=$multiplier temp=$temp', async c => {
    expect(reference.engine).toBe('ngspice-47');
    expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
    const result = await simulate(c.deck);
    const ac = result.ac!;
    for (const [signal, name, floor] of signals) {
      const op = signal.startsWith('v(') ? result.dc!.voltage(name) : result.dc!.current(name);
      expect(Math.abs(op - c.op[signal]), `OP ${signal}`).toBeLessThanOrEqual(floor * 1e-4 + 2e-5 * Math.abs(c.op[signal]));
    }
    expect(ac.frequencies).toHaveLength(c.samples.length);
    for (const [signal, name, floor] of signals) {
      const actual = signal.startsWith('v(') ? ac.voltage(name) : ac.current(name);
      expect(actual, signal).toHaveLength(c.samples.length);
      const polarErrors = actual.map((v, i) => {
        const [re, im] = c.samples[i][signal];
        const magnitude = Math.hypot(re, im);
        const phase = Math.atan2(im, re) * 180 / Math.PI;
        return { magnitude: Math.abs(v.magnitude - magnitude) / Math.max(floor, magnitude), phase: magnitude > floor ? Math.abs(((v.phase - phase + 540) % 360) - 180) : 0 };
      });
      console.log(JSON.stringify({ kind: 'polar', signal, maxMagnitude: Math.max(...polarErrors.map(e => e.magnitude)), rmsMagnitude: Math.sqrt(polarErrors.reduce((s, e) => s + e.magnitude ** 2, 0) / polarErrors.length), maxPhase: Math.max(...polarErrors.map(e => e.phase)), rmsPhase: Math.sqrt(polarErrors.reduce((s, e) => s + e.phase ** 2, 0) / polarErrors.length) }));
      for (let part = 0; part < 2; part++) {
        const peak = Math.max(floor, ...c.samples.map(s => Math.abs(s[signal][part])));
        const errors = actual.map((v, i) => {
          expect(ac.frequencies[i] / c.samples[i].frequency[0]).toBeCloseTo(1, 10);
          return Math.abs(complex(v)[part] - c.samples[i][signal][part]) / peak;
        });
        const max = Math.max(...errors);
        const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
        console.log(JSON.stringify({ pmos: c.pmos, bias: c.bias, calc: c.calc, explicit: c.explicit, signal, part, max, rms }));
        expect(max, `${signal} part ${part}`).toBeLessThanOrEqual(0.01);
      }
    }
  });
  it.each(['.noise v(out) VIN dec 2 1e6 1e9', '.pz in 0 out 0 cur pz', '.tran 1n 2n'])('rejects %s', async analysis => {
    await expect(simulate(reference.cases[0].deck.replace('.ac dec 2 1e6 1e9', analysis))).rejects.toThrow(/ACM/);
  });
  it.each(['NQSMOD=1 ACNQSMOD=0', 'NQSMOD=0 ACNQSMOD=1'])('rejects NQS %s', async mode => {
    await expect(simulate(reference.cases[0].deck.replace('NQSMOD=0 ACNQSMOD=0', mode))).rejects.toThrow();
  });
  it.each(['RD=1', 'RS=1', 'RDC=1', 'RSC=1', 'RSH=1'])('rejects series parameter %s', async parameter => {
    await expect(simulate(reference.cases[0].deck.replace('HDIF=0.4u', `HDIF=0.4u ${parameter}`))).rejects.toThrow();
  });
});