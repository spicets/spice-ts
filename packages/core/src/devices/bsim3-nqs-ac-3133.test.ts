import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { MNAAssembler } from '../mna/assembler.js';
import { BSIM3v3 } from './bsim3v3.js';

type Sample = Record<string, [number, number]>;
type Case = { pmos: boolean; nqs: number; deck: string; sha256: string; samples: Sample[] };
const reference = JSON.parse(readFileSync(new URL('../../../../benchmarks/bsim3-nqs-ac/ngspice.json', import.meta.url), 'utf8')) as { engine: string; cases: Case[] };
const testDeck = (pmos: boolean, nqs: number) => reference.cases.find(c => c.pmos === pmos && c.nqs === nqs)!.deck;
const signals = [ ['v(in)', 'in', 1e-4], ['v(out)', 'out', 1e-4], ['i(vdd)', 'vdd', 1e-10], ['i(vin)', 'vin', 1e-10] ] as const;

describe('BSIM3 NQSMOD AC (#3133)', () => {
  it.each(reference.cases)('matches ngspice-47 pmos=$pmos nqs=$nqs', async c => {
    expect(reference.engine).toBe('ngspice-47');
    expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
    const ac = (await simulate(c.deck)).ac!;
    expect(ac.frequencies).toHaveLength(c.samples.length);
    for (const [signal, name, floor] of signals) {
      const actual = signal.startsWith('v(') ? ac.voltage(name) : ac.current(name);
      for (let part = 0; part < 2; part++) {
        const peak = Math.max(floor, ...c.samples.map(s => Math.abs(s[signal][part])));
        const errors = actual.map((v, i) => {
          const angle = v.phase * Math.PI / 180;
          const value = v.magnitude * (part === 0 ? Math.cos(angle) : Math.sin(angle));
          expect(ac.frequencies[i] / c.samples[i].frequency[0]).toBeCloseTo(1, 10);
          return Math.abs(value - c.samples[i][signal][part]) / peak;
        });
        const max = Math.max(...errors);
        const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
        console.log(c.pmos ? 'PMOS' : 'NMOS', c.nqs, signal, part === 0 ? 're' : 'im', { max, rms });
        expect(max).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it.each([false, true])('has a causal NQS response for pmos=%s in both engines', async pmos => {
    const [qs, nqs] = reference.cases.filter(c => c.pmos === pmos);
    const a = (await simulate(qs.deck)).ac!.voltage('out');
    const b = (await simulate(nqs.deck)).ac!.voltage('out');
    const complex = (v: { magnitude: number; phase: number }) => [v.magnitude * Math.cos(v.phase * Math.PI / 180), v.magnitude * Math.sin(v.phase * Math.PI / 180)];
    const nativeDelta = Math.max(...qs.samples.map((s, i) => Math.hypot(s['v(out)'][0] - nqs.samples[i]['v(out)'][0], s['v(out)'][1] - nqs.samples[i]['v(out)'][1])));
    const actualDelta = Math.max(...a.map((v, i) => { const x = complex(v), y = complex(b[i]); return Math.hypot(x[0] - y[0], x[1] - y[1]); }));
    const peak = Math.max(...qs.samples.map(s => Math.hypot(...s['v(out)'])));
    console.log(pmos ? 'PMOS' : 'NMOS', 'QS-NQS peak-normalized delta', { native: nativeDelta / peak, actual: actualDelta / peak });
    expect(nativeDelta / peak).toBeGreaterThan(0.01);
    expect(actualDelta / peak).toBeGreaterThan(0.01);
  });

  it('isolates repeated and parallel instances', async () => {
    const single = testDeck(false, 1);
    const doubled = single.replace('M1 out in 0 0 MOD W=', 'M1 out in 0 0 MOD M=2 W=');
    const parallel = single.replace('M1 out in 0 0 MOD W=10u L=0.5u AD=5p AS=5p PD=12u PS=12u', 'M1 out in 0 0 MOD W=10u L=0.5u AD=5p AS=5p PD=12u PS=12u\nM2 out in 0 0 MOD W=10u L=0.5u AD=5p AS=5p PD=12u PS=12u');
    const first = (await simulate(single)).ac!.voltage('out');
    const a = (await simulate(doubled)).ac!.voltage('out');
    const b = (await simulate(parallel)).ac!.voltage('out');
    expect((await simulate(single)).ac!.voltage('out')).toEqual(first);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].magnitude).toBeCloseTo(b[i].magnitude, 10);
      expect(a[i].phase).toBeCloseTo(b[i].phase, 8);
    }
  });

  it('includes frequency-dependent relaxation in direct AC stamps', () => {
    const compiled = parse(testDeck(false, 1)).compile();
    const device = compiled.devices.find((d): d is BSIM3v3 => d instanceof BSIM3v3)!;
    const direct = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
    const split = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
    const omega = 2 * Math.PI * 1e10;
    device.stampAC(direct.getStampContext(), omega);
    device.stampDynamic(split.getStampContext());
    device.stampFrequencyConductance(split.getStampContext(), omega);
    const values = (a: MNAAssembler) => Array.from({ length: compiled.nodeCount }, (_, r) =>
      Array.from({ length: compiled.nodeCount }, (_, c) => [a.G.get(r, c), a.C.get(r, c)]));
    expect(values(direct)).toEqual(values(split));
  });

  it('rejects pole-zero analysis with NQSMOD rather than omitting its dynamics', async () => {
    const pz = testDeck(false, 1).replace('.ac dec 10 1e6 1e12', '.pz in 0 out 0 cur pz');
    await expect(simulate(pz)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER', parameter: 'NQSMOD' });
  });

  it('keeps quasi-static pole-zero analysis available', async () => {
    const pz = testDeck(false, 0).replace('.ac dec 10 1e6 1e12', '.pz in 0 out 0 cur pz');
    await expect(simulate(pz)).resolves.toMatchObject({ poleZero: expect.anything() });
  });

  it('rejects pole-zero analysis with ACNQSMOD', async () => {
    const pz = testDeck(false, 0).replace('ACNQSMOD=0', 'ACNQSMOD=1')
      .replace('.ac dec 10 1e6 1e12', '.pz in 0 out 0 cur pz');
    await expect(simulate(pz)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER', parameter: 'ACNQSMOD' });
  });

  it('keeps NQSMOD noise unsupported with a structured error', async () => {
    const noise = testDeck(false, 1).replace('.ac dec 10 1e6 1e12', '.noise v(out) VIN dec 10 1e6 1e12');
    await expect(simulate(noise)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER', parameter: 'NQSMOD' });
  });
});
