import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { UnsupportedModelParameterError } from '../errors.js';

type Oracle = { name: string; time: number[]; signals: Record<string, number[]> };
const dir = new URL('./fixtures/bjt-quasisat-tran-3125/', import.meta.url);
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

describe('BJT zero-QCO quasi-saturation transient (#3125)', () => {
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

  it('rejects positive QCO even after an uncharged quasi-saturation device', async () => {
    const input = deck('npn-active').replace('Q1 c b e mod', 'Q1 c b e mod\nQ2 c b e charged\n.model charged npn (RCO=50 VO=10 GAMMA=1e-11 QCO=1p)');
    await expect(simulate(input)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });

  it('leaves RCO=0 transient outputs identical', async () => {
    const input = deck('npn-active').replace('RCO=50 VO=10 GAMMA=1e-11 QCO=0', '');
    const disabled = input.replace('BF=100', 'BF=100 RCO=0 VO=10 GAMMA=1e-11 QCO=0');
    const baseline = (await simulate(input)).transient!;
    const actual = (await simulate(disabled)).transient!;
    expect(actual.time).toEqual(baseline.time);
    for (const node of ['c', 'b', 'e']) expect(actual.voltage(node)).toEqual(baseline.voltage(node));
    for (const source of ['vcc', 'vbb', 'vee']) expect(actual.current(source)).toEqual(baseline.current(source));
  });
});
