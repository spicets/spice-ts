import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { BSIM4 } from './device.js';
import type { StampContext } from '../device.js';

// Authored for issue #3429, MIT licensed.
function deck(polarity: 'n' | 'p', variant: number, mobility: number): string {
  const sign = polarity === 'n' ? 1 : -1;
  const [low, high] = variant === 0 ? [0.8, 1.0] : [0.65, 1.15];
  return `MIT BSIM4 MOBMOD transient #3429
Vdd vdd 0 ${sign * 1.8}
Vg g 0 PULSE(${sign * low} ${sign * high} 2n 1n 1n 5n 12n)
Rd vdd d 1k
Cload d 0 1p
M1 d g 0 0 DUT L=1u W=10u
.model DUT ${polarity === 'n' ? 'NMOS' : 'PMOS'} level=54 version=4.8.3 mobmod=${mobility} tempmod=0 permod=1 wpemod=0 capmod=2 rgatemod=0 rbodymod=0 rdsmod=0
.options method=trap reltol=1e-6
.tran 0.1n 20n
.end
`;
}

describe('BSIM4 MOBMOD transient reference', () => {
  it('establishes repeated ngspice-47 and MOBMOD0 parity', async () => {
    const generating = process.env.BSIM4_MOB3_GENERATE === '1';
    if (generating) expect(execFileSync('ngspice', ['--version'], { encoding: 'utf8' })).toContain('ngspice-47 ');
    const dir = mkdtempSync(join(tmpdir(), 'mob3-3429-'));
    const fixture = new URL('./mobmod3-transient-vectors.json', import.meta.url);
    const references: Record<string, { sha256: string; rows: number[][] }> = generating ? {} : JSON.parse(readFileSync(fixture, 'utf8'));
    try {
      const losses: string[] = [];
      for (const mobility of [0, 3]) for (const polarity of ['n', 'p'] as const) for (const variant of [0, 1]) {
        const text = deck(polarity, variant, mobility), file = join(dir, 'deck.cir'), data = join(dir, 'out.dat');
        const key = `${mobility}-${polarity}-${variant}`;
        const sha256 = createHash('sha256').update(text).digest('hex');
        if (generating) {
          writeFileSync(file, text.replace('.end\n', `.control\nset wr_singlescale\nset numdgt=17\nrun\nwrdata ${data} v(d) i(vdd) i(vg)\nquit\n.endc\n.end\n`));
          execFileSync('ngspice', ['-b', file], { stdio: 'pipe' });
          const first = readFileSync(data, 'utf8');
          execFileSync('ngspice', ['-b', file], { stdio: 'pipe' });
          expect(readFileSync(data, 'utf8')).toBe(first);
          references[key] = { sha256, rows: first.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number)) };
        }
        expect(references[key].sha256).toBe(sha256);
        const rows = references[key].rows;
        expect(rows.length).toBeGreaterThan(2);
        expect(rows.every(row => row.length === 4 && row.every(Number.isFinite))).toBe(true);
        const actual = (await simulate(text)).transient!;
        expect(actual.time[0]).toBeLessThanOrEqual(rows[0][0]);
        expect(actual.time.at(-1)!).toBeGreaterThanOrEqual(rows.at(-1)![0] - 1e-22);
        for (const [col, values, floor, signal] of [[1, actual.voltage('d'), 1e-6, 'v(d)'], [2, actual.current('Vdd'), 1e-10, 'i(vdd)'], [3, actual.current('Vg'), 1e-10, 'i(vg)']] as const) {
          const peak = Math.max(floor, ...rows.map(row => Math.abs(row[col])));
          let j = 0;
          const errors = rows.map(row => {
            while (j + 1 < actual.time.length - 1 && actual.time[j + 1] < row[0]) j++;
            const f = (row[0] - actual.time[j]) / (actual.time[j + 1] - actual.time[j]);
            return Math.abs(values[j] + f * (values[j + 1] - values[j]) - row[col]) / peak;
          });
          const max = Math.max(...errors), rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
          console.info(`${key} ${signal} n=${rows.length} max=${max} rms=${rms}`);
          if (!(max <= 0.001 && rms <= 0.002)) losses.push(`${key} ${signal} max=${max} rms=${rms}`);
        }
      }
      expect(losses).toEqual([]);
      if (generating) writeFileSync(fixture, JSON.stringify(references));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it('retains measurable intrinsic and overlap gate charge', async () => {
    const base = deck('n', 1, 3).replace('mobmod=3', 'mobmod=3 cgso=0 cgdo=0 cgbo=0 cf=0');
    const intrinsic = (await simulate(base)).transient!.current('Vg');
    const overlap = (await simulate(base.replace('cgso=0 cgdo=0', 'cgso=1n cgdo=1n'))).transient!.current('Vg');
    expect(Math.max(...intrinsic.map(Math.abs))).toBeGreaterThan(1e-8);
    expect(Math.max(...overlap.map(Math.abs)) - Math.max(...intrinsic.map(Math.abs))).toBeGreaterThan(1e-6);
  });
  it.each(['tempmod=1', 'tempmod=2', 'tempmod=3', 'permod=0', 'wpemod=1', 'capmod=0', 'capmod=1', 'rgatemod=1', 'rbodymod=1', 'rdsmod=1', 'trnqsmod=1', 'acnqsmod=1'])('rejects %s transient', async option => {
    const text = deck('n', 0, 3);
    const key = option.split('=')[0];
    const changed = text.includes(`${key}=`) ? text.replace(new RegExp(`${key}=\\d+`), option) : text.replace('mobmod=3', `mobmod=3 ${option}`);
    await expect(simulate(changed)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('rejects source and drain series resistance', async () => {
    for (const option of ['nrd=1', 'nrs=1']) {
      const text = deck('n', 0, 3).replace('W=10u', `W=10u ${option}`).replace('mobmod=3', 'mobmod=3 rsh=100');
      await expect(simulate(text)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
    }
  });
  it.each([1, -1] as const)('conserves and resets charge history for polarity %i', polarity => {
    const voltage = [0.8, 1, 0, 0].map(x => x * polarity);
    const device = new BSIM4('M', [0, 1, 2, 3], { level: 54, mobmod: 3, cgso: 1e-9, cgdo: 1e-9 }, { l: 1e-6, w: 10e-6 }, polarity);
    const G = new Float64Array(16), B = new Float64Array(4);
    const ctx: StampContext = { stampG: (r, c, x) => { G[4*r+c] += x; }, stampC: () => {}, stampB: (r, x) => { B[r] += x; }, getVoltage: n => voltage[n], getCurrent: () => 0, time: 1e-12, dt: 1e-12, numNodes: 4, sourceScale: 1, useDcSourceValue: false };
    function run() {
      voltage[1] = polarity;
      device.acceptTransientStep(ctx);
      voltage[1] = polarity * 1.1;
      G.fill(0); B.fill(0);
      device.stampTransientCharge(ctx, { method: 'euler', dt: ctx.dt });
      device.acceptTransientStep(ctx);
      B.fill(0);
      device.stampAcceptedChargeCurrent(ctx);
      return Array.from(B);
    }
    const first = run();
    expect(Math.abs(first[1])).toBeGreaterThan(1e-6);
    expect(first.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 14);
    device.resetTransient();
    B.fill(0); device.stampAcceptedChargeCurrent(ctx);
    expect(Array.from(B)).toEqual([0, 0, 0, 0]);
    expect(run()).toEqual(first);
  });
});
