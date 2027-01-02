import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { BSIM4 } from './device.js';
import type { StampContext } from '../device.js';

// Original authored circuits, MIT license. ngspice-47 was run twice per unchanged deck.
function deck(polarity: 'n' | 'p', swing: number, mob: number) {
  const s = polarity === 'n' ? 1 : -1;
  return `Original MIT BSIM4 MOBMOD transient probe
Vdd vdd 0 ${s * 1.8}
Vg g 0 PULSE(${s * 0.8} ${s * swing} 2n 1n 1n 5n 12n)
Rd vdd d 1k
Cload d 0 1p
Vs s 0 0
M1 d g s 0 DUT L=1u W=10u
.model DUT ${polarity === 'n' ? 'NMOS' : 'PMOS'} level=54 version=4.8.3 mobmod=${mob} tempmod=0 permod=1 wpemod=0 capmod=2 rgatemod=0 rbodymod=0 rdsmod=0 cgso=2e-10 cgdo=2e-10
.options method=gear
.tran 0.1n 20n
.end
`;
}
type Oracle = { polarity: 'n' | 'p'; swing: number; mob: number; sha256: string; rows: number[][] };
const cases = JSON.parse(readFileSync(new URL('./__fixtures__/mobmod2-tran/ngspice47.json', import.meta.url), 'utf8')) as Oracle[];
describe('BSIM4 MOBMOD2 transient', () => {
  it.each(cases)('$polarity swing=$swing mob=$mob agrees with native ngspice timestamps', async ({ polarity, swing, mob, sha256, rows }) => {
    const text = deck(polarity, swing, mob);
    expect(createHash('sha256').update(text).digest('hex')).toBe(sha256);
    const result = (await simulate(text)).transient!;
    for (const [label, col, values, floor] of [['v(d)', 1, result.voltage('d'), 1e-6], ['i(vdd)', 2, result.current('Vdd'), 1e-10], ['i(vg)', 3, result.current('Vg'), 1e-10], ['i(vs)', 4, result.current('Vs'), 1e-10]] as const) {
      const peak = Math.max(floor, ...rows.map(row => Math.abs(row[col])));
      let j = 0;
      const errors = rows.map(row => {
        while (j + 1 < result.time.length - 1 && result.time[j + 1] < row[0]) j++;
        const f = (row[0] - result.time[j]) / (result.time[j + 1] - result.time[j]);
        return Math.abs(values[j] + f * (values[j + 1] - values[j]) - row[col]) / peak;
      });
      const max = Math.max(...errors), rms = Math.sqrt(errors.reduce((sum, x) => sum + x*x, 0) / errors.length);
      console.info(`${polarity} swing=${swing} mob=${mob} ${label} max=${max} rms=${rms}`);
      expect(max).toBeLessThanOrEqual(0.01);
      expect(rms).toBeLessThanOrEqual(0.002);
    }
  });
  it.each(['tempmod=1', 'permod=0', 'wpemod=1', 'capmod=1', 'rgatemod=1', 'rbodymod=1', 'rdsmod=1', 'rsh=100'])(
    'retains typed rejection for %s', async parameter => {
      const [key] = parameter.split('=');
      const text = deck('n', 1, 2).replace(new RegExp(`${key}=[^ ]+`), parameter).replace('L=1u W=10u', 'L=1u W=10u NRD=1');
      const withResistance = key === 'rsh' ? text.replace('mobmod=2', 'mobmod=2 rsh=100') : text;
      await expect(simulate(withResistance)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_PARAMETER' });
    });
  it.each([1, -1] as const)('conserves charge and resets history for polarity %s', polarity => {
    const device = new BSIM4('M', [0, 1, 2, 3], { level: 54, mobmod: 2, cgso: 2e-10, cgdo: 2e-10 }, { l: 1e-6, w: 10e-6 }, polarity);
    const voltage = [0.8 * polarity, 0.8 * polarity, 0, 0], G = new Float64Array(16), B = new Float64Array(4);
    const ctx: StampContext = { stampG: (r, c, x) => { G[4*r+c] += x; }, stampC: () => {}, stampB: (r, x) => { B[r] += x; }, getVoltage: n => voltage[n], getCurrent: () => 0, time: 1e-12, dt: 1e-12, numNodes: 4, sourceScale: 1, useDcSourceValue: false };
    const run = () => {
      device.acceptTransientStep(ctx); voltage[1] += polarity * 0.1;
      device.stampTransientCharge(ctx, { method: 'euler', dt: ctx.dt }); device.acceptTransientStep(ctx);
      B.fill(0); device.stampAcceptedChargeCurrent(ctx);
      return Array.from(B);
    };
    const first = run();
    expect(Math.max(...first.map(Math.abs))).toBeGreaterThan(0);
    expect(Math.abs(first.reduce((a, b) => a+b, 0))).toBeLessThan(1e-14);
    device.resetTransient(); B.fill(0); device.stampAcceptedChargeCurrent(ctx);
    expect(Array.from(B)).toEqual([0, 0, 0, 0]);
    voltage[1] -= polarity * 0.1;
    expect(run()).toEqual(first);
  });
  it('overlap charge changes the output waveform', async () => {
    const text = deck('n', 1.2, 2);
    const a = (await simulate(text)).transient!;
    const b = (await simulate(text.replace('cgso=2e-10 cgdo=2e-10', 'cgso=0 cgdo=0'))).transient!;
    let j = 0, max = 0;
    for (let i=0; i<a.time.length; i++) {
      while (j+1 < b.time.length-1 && b.time[j+1] < a.time[i]) j++;
      const f = (a.time[i]-b.time[j])/(b.time[j+1]-b.time[j]);
      max = Math.max(max, Math.abs(a.voltage('d')[i] - (b.voltage('d')[j] + f*(b.voltage('d')[j+1]-b.voltage('d')[j]))));
    }
    expect(max).toBeGreaterThan(1e-7);
  });
});
