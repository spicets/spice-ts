import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { BJT } from './bjt.js';
import type { StampContext } from './device.js';

type Oracle = { name: string; time: number[]; signals: Record<string, number[]> };
const dir = new URL('./fixtures/bjt-quasisat-tran-3128/', import.meta.url);
const oracle = JSON.parse(readFileSync(new URL('oracle.json', dir), 'utf8')) as Oracle[];
const deck = (name: string) => readFileSync(new URL(`${name}.cir`, dir), 'utf8');

function interpolate(times: ArrayLike<number>, values: ArrayLike<number>, target: number): number {
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (times[mid] < target) low = mid; else high = mid;
  }
  if (target === times[low]) return values[low];
  if (target === times[high]) return values[high];
  return values[low] + (values[high] - values[low]) * (target - times[low]) / (times[high] - times[low]);
}

describe('BJT positive-QCO quasi-saturation transient (#3128)', () => {
  it.each(oracle)('$name matches ngspice-47 at native timepoints', async fixture => {
    const result = (await simulate(deck(fixture.name))).transient!;
    expect(result.time[0]).toBeLessThanOrEqual(fixture.time[0]);
    expect(result.time[result.time.length - 1]).toBeGreaterThanOrEqual(fixture.time[fixture.time.length - 1]);
    const errors: Record<string, { max: number; rms: number }> = {};
    for (const signal of ['v(c)', 'v(b)', 'v(e)', 'i(vcc)', 'i(vbb)', 'i(vee)']) {
      const ref = fixture.signals[signal];
      const values = signal.startsWith('v(') ? result.voltage(signal.slice(2, -1)) : result.current(signal.slice(2, -1));
      const peak = Math.max(signal.startsWith('v(') ? 1e-4 : 1e-10, ...ref.map(Math.abs));
      const delta = ref.map((v, i) => (interpolate(result.time, values, fixture.time[i]) - v) / peak);
      errors[signal] = { max: Math.max(...delta.map(Math.abs)), rms: Math.sqrt(delta.reduce((sum, d) => sum + d * d, 0) / delta.length) };
    }
    console.info(fixture.name, errors);
    for (const [signal, metric] of Object.entries(errors)) expect(metric.max, signal).toBeLessThanOrEqual(0.01);
  });

  it('changes the saturated transient response when QCO is enabled', async () => {
    const input = deck('npn-saturated');
    const charged = (await simulate(input)).transient!;
    const uncharged = (await simulate(input.replace('QCO=1p', 'QCO=0'))).transient!;
    const native = oracle.find(fixture => fixture.name === 'npn-saturated')!;
    const unchargedOracle = JSON.parse(readFileSync(new URL('../bjt-quasisat-tran-3125/oracle.json', dir), 'utf8')) as Oracle[];
    const baseline = unchargedOracle.find(fixture => fixture.name === 'npn-saturated')!;
    const actual = native.time.map(t => interpolate(charged.time, charged.current('vcc'), t)
      - interpolate(uncharged.time, uncharged.current('vcc'), t));
    const reference = native.time.map((t, i) => native.signals['i(vcc)'][i]
      - interpolate(baseline.time, baseline.signals['i(vcc)'], t));
    const peak = Math.max(...reference.map(Math.abs));
    const error = Math.max(...actual.map((v, i) => Math.abs(v - reference[i])));
    console.info('QCO storage native peak and difference error', { peak, error });
    expect(peak).toBeGreaterThan(1e-5);
    expect(error / peak).toBeLessThanOrEqual(0.01);
  });

  it('uses the AC epi capacitances as derivatives of integrated charge', () => {
    const device = new BJT('Q1', [0, 1, -1, -1, 1, 2], { RCO: 50, VO: 10, GAMMA: 1e-11, QCO: 1e-10 });
    let base = 0.7;
    const c = new Map<string, number>();
    const b = new Map<number, number>();
    const ctx: StampContext = {
      getVoltage: n => n === 0 ? 0.1 : n === 1 ? base : n === 2 ? 0.2 : 0,
      getCurrent: () => 0, stampG: () => {},
      stampB: (row, value) => b.set(row, (b.get(row) ?? 0) + value),
      stampC: (row, col, value) => c.set(`${row},${col}`, (c.get(`${row},${col}`) ?? 0) + value),
      time: 0, dt: 1, numNodes: 3, sourceScale: 1, useDcSourceValue: false,
    };
    device.stampDynamic!(ctx);
    device.resetTransient();
    device.acceptTransientStep(ctx);
    base += 1e-7;
    device.stampTransientCharge(ctx, { method: 'euler', dt: 1 });
    device.acceptTransientStep(ctx);
    b.clear();
    device.stampAcceptedChargeCurrent(ctx);
    for (const node of [0, 2]) {
      const derivative = (b.get(node) ?? 0) / 1e-7;
      expect(Math.abs(derivative / c.get(`${node},1`)! + 1)).toBeLessThan(1e-5);
    }
  });

  it('does not commit rejected trials and resets charge history for repeated runs', () => {
    const device = new BJT('Q1', [0, 1, -1, -1, 1, 2], { RCO: 50, VO: 10, GAMMA: 1e-11, QCO: 1e-10 });
    let base = 0.7;
    const stamps: number[] = [];
    const ctx: StampContext = {
      getVoltage: n => n === 0 ? 0.1 : n === 1 ? base : n === 2 ? 0.2 : 0,
      getCurrent: () => 0, stampG: (r, c, v) => { stamps.push(r, c, v); },
      stampB: (r, v) => { stamps.push(r, v); }, stampC: () => {},
      time: 0, dt: 1e-9, numNodes: 3, sourceScale: 1, useDcSourceValue: false,
    };
    const run = (retry: boolean): number[] => {
      device.resetTransient();
      base = 0.7;
      device.acceptTransientStep(ctx);
      for (const next of [0.71, 0.72, 0.705]) {
        if (retry) {
          base = 0.74;
          device.beginTransientNewton();
          device.stampTransientCharge(ctx, { method: 'euler', dt: 2e-9 });
        }
        base = next;
        device.beginTransientNewton();
        stamps.length = 0;
        device.stampTransientCharge(ctx, { method: 'euler', dt: 1e-9 });
        device.acceptTransientStep(ctx);
      }
      return [...stamps];
    };
    const expected = run(false);
    expect(run(true)).toEqual(expected);
    expect(run(false)).toEqual(expected);
  });
});
