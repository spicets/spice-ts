import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { BSIM4 } from './device.js';
import type { StampContext } from '../device.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';


// Self-authored circuit, MIT licensed as part of this repository.
function deck(external: boolean, polarity: 'n' | 'p' = 'n', mode: 'zero' | 'drain' | 'source' | 'both' = 'both', method: 'trap' | 'gear' = 'trap', m = 1): string {
  const sign = polarity === 'n' ? 1 : -1;
  const [nrd, nrs] = ({ zero: [2, 1], drain: [2, 0], source: [0, 1], both: [2, 1] })[mode];
  const rsh = mode === 'zero' ? 0 : 50;
  const d = external && rsh && nrd ? 'di' : 'd';
  const s = external && rsh && nrs ? 'si' : '0';
  return `BSIM4 RSH transient
Vdd vdd 0 ${sign * 1.8}
Vg g 0 PULSE(${sign * 0.8} ${sign * 1.0} 2n 1n 1n 5n 12n)
Rd vdd d 1k
${d === 'di' ? `Rdi d di ${100 / m}\n` : ''}${s === 'si' ? `Rsi si 0 ${50 / m}\n` : ''}M1 ${d} g ${s} 0 DUT L=1u W=10u NRD=${nrd} NRS=${nrs} M=${m}
.model DUT ${polarity === 'n' ? 'NMOS' : 'PMOS'} level=54 version=4.8.3 capmod=2 RSH=${external ? 0 : rsh}
.options method=${method}
.tran 0.1n 20n
.end
`;
}

describe('BSIM4 RSH transient', () => {

  for (const polarity of [1, -1] as const) {
    it(`stamps charge at intrinsic nodes and conserves charge, polarity ${polarity}`, () => {
      const voltage = [0.8, 1, 0, 0, 0.7, 0.1].map(x => x * polarity);
      const actual = new BSIM4('M1', [0, 1, 2, 3, 4, 5], { level: 54, rsh: 50 }, { l: 1e-6, w: 10e-6, nrd: 2, nrs: 1 }, polarity);
      const reference = new BSIM4('M2', [4, 1, 5, 3], { level: 54 }, { l: 1e-6, w: 10e-6 }, polarity);
      function context() {
        const G = new Float64Array(36), B = new Float64Array(6);
        const ctx: StampContext = { stampG: (r, c, x) => { G[6*r+c] += x; }, stampC: () => {}, stampB: (r, x) => { B[r] += x; }, getVoltage: n => voltage[n], getCurrent: () => 0, time: 1e-12, dt: 1e-12, numNodes: 6, sourceScale: 1, useDcSourceValue: false };
        return { G, B, ctx };
      }
      const a = context(), b = context();
      for (const [device, { ctx }] of [[actual, a], [reference, b]] as const) device.acceptTransientStep(ctx);
      voltage[1] += polarity * 0.1;
      for (const [device, { ctx }] of [[actual, a], [reference, b]] as const) device.stampTransientCharge(ctx, { method: 'euler', dt: 1e-12 });
      expect(Array.from(a.G)).toEqual(Array.from(b.G));
      expect(Array.from(a.B)).toEqual(Array.from(b.B));
      expect(a.G[6*4+4]).not.toBe(0);
      for (const node of [0, 2]) {
        expect(a.B[node]).toBe(0);
        for (let col = 0; col < 6; col++) { expect(a.G[6*node+col]).toBe(0); expect(a.G[6*col+node]).toBe(0); }
      }
      expect(a.B.reduce((sum, value) => sum + value, 0)).toBeCloseTo(0, 14);
    });
  }
  for (const polarity of ['n', 'p'] as const) for (const mode of ['zero', 'drain', 'source', 'both'] as const) for (const method of ['trap', 'gear'] as const) for (const m of [1, 2]) it(`${polarity}-${mode}-${method}-m${m} matches explicit resistors`, async () => {
    const actual = (await simulate(deck(false, polarity, mode, method, m))).transient!;
    const expected = (await simulate(deck(true, polarity, mode, method, m))).transient!;
    expect(actual.time.length).toBeGreaterThan(2);
    for (const [values, reference, floor] of [[actual.voltage('d'), expected.voltage('d'), 1e-4], [actual.current('Vdd'), expected.current('Vdd'), 1e-12]] as const) {
      const peak = Math.max(floor, ...reference.map(Math.abs));
      let j = 0;
      for (let i = 0; i < actual.time.length; i++) {
        const t = actual.time[i];
        while (j + 1 < expected.time.length - 1 && expected.time[j + 1] < t) j++;
        const f = (t - expected.time[j]) / (expected.time[j + 1] - expected.time[j]);
        const target = reference[j] + f * (reference[j + 1] - reference[j]);
        expect(Number.isFinite(values[i])).toBe(true);
        expect(Math.abs(values[i] - target) / peak).toBeLessThan(0.01);
      }
    }
  });
  for (const parameter of ['rgatemod=1 rshg=100', 'rbodymod=1'] as const) it(`rejects RSH with ${parameter}`, async () => {
    await expect(simulate(deck(false).replace('capmod=2', `capmod=2 ${parameter}`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});

// Optional local oracle. Identical circuit cards, with ngspice output controls added.
// Existing BSIM4 transient bound is 1% peak-normalized (grounded-channel-transient.test.ts).
const oracle = process.env.BSIM4_NGSPICE_ORACLE === '1' ? it : it.skip;
oracle('compares against ngspice-47', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bsim4-rsh-'));
  try {
    for (const polarity of ['n', 'p'] as const) for (const mode of ['zero', 'drain', 'source', 'both'] as const) for (const method of ['trap', 'gear'] as const) for (const m of [1, 2]) {
      const text = deck(false, polarity, mode, method, m);
      const file = join(dir, 'deck.cir'), data = join(dir, 'out.dat');
      writeFileSync(file, text.replace('.end\n', `.control\nset wr_singlescale\nset numdgt=17\nrun\nwrdata ${data} v(d) i(vdd)\nquit\n.endc\n.end\n`));
      execFileSync('ngspice', ['-b', file], { stdio: 'pipe' });
      const rows = readFileSync(data, 'utf8').trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
      const result = (await simulate(text)).transient!;
      for (const [column, values, floor] of [[1, result.voltage('d'), 1e-4], [2, result.current('Vdd'), 1e-12]] as const) {
        const peak = Math.max(floor, ...rows.map(row => Math.abs(row[column])));
        let j = 0;
        const errors = rows.map(row => {
          while (j + 1 < result.time.length - 1 && result.time[j + 1] < row[0]) j++;
          const f = (row[0] - result.time[j]) / (result.time[j + 1] - result.time[j]);
          return Math.abs(values[j] + f * (values[j + 1] - values[j]) - row[column]) / peak;
        });
        const max = Math.max(...errors), rms = Math.sqrt(errors.reduce((sum, x) => sum + x*x, 0) / errors.length);
        console.info(`${polarity}-${mode}-${method}-m${m} ${column === 1 ? 'voltage' : 'current'} points=${rows.length}/${result.time.length} max=${max} rms=${rms}`);
        expect(max).toBeLessThanOrEqual(0.01);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 120000);
