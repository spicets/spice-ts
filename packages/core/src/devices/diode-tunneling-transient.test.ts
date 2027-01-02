import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { Diode } from './diode.js';

const oracle: Array<{ name: string; temp: number; deck: string; sha256: string; samples: number[][] }> =
  JSON.parse(readFileSync(new URL('./diode-tunneling-transient-oracle.json', import.meta.url), 'utf8'));

function interpolate(times: ArrayLike<number>, values: ArrayLike<number>, time: number): number {
  let index = 0;
  while (index < times.length - 2 && times[index + 1]! < time) index++;
  const fraction = (time - times[index]!) / (times[index + 1]! - times[index]!);
  return values[index]! + fraction * (values[index + 1]! - values[index]!);
}

describe('charge-free diode tunneling transient', () => {
  for (const reference of oracle) {
    it(`matches ngspice-47: ${reference.name} at ${reference.temp} C`, async () => {
      expect(createHash('sha256').update(reference.deck).digest('hex')).toBe(reference.sha256);
      expect(reference.samples).toHaveLength(121);
      const tran = (await simulate(reference.deck)).transient!;
      expect(tran.time.length).toBeGreaterThan(1);
      const voltage = tran.voltage('out');
      const current = tran.current('V1');
      const errors = [[], []] as number[][];
      for (const [time, v, i] of reference.samples) {
        expect(time!).toBeGreaterThanOrEqual(tran.time[0]!);
        expect(time!).toBeLessThanOrEqual(tran.time[tran.time.length - 1]! + 1e-20);
        errors[0]!.push(Math.abs(interpolate(tran.time, voltage, time!) - v!));
        errors[1]!.push(Math.abs(interpolate(tran.time, current, time!) - i!));
      }
      const metrics = errors.map(e => ({ max: Math.max(...e), rms: Math.sqrt(e.reduce((sum, x) => sum + x*x, 0) / e.length) }));
      console.info(JSON.stringify({name: reference.name, temp: reference.temp, count: reference.samples.length, voltage: metrics[0], current: metrics[1]}));
      expect(metrics[0]!.max).toBeLessThan(1e-3);
      expect(metrics[0]!.rms).toBeLessThan(1e-3);
      expect(metrics[1]!.max).toBeLessThan(1e-6);
      expect(metrics[1]!.rms).toBeLessThan(1e-6);
    });
  }
  it.each([-20, 90])('distinguishes coefficients, AREA and PJ at %s C', async (temp) => {
    const outputs = new Map<string, number>();
    for (const reference of oracle.filter(row => row.temp === temp)) {
      const tran = (await simulate(reference.deck)).transient!;
      outputs.set(reference.name, interpolate(tran.time, tran.voltage('out'), 1e-9));
    }
    for (const [low, high] of [
      ['zero', 'bottom'], ['zero', 'side'], ['bottom', 'combined'],
      ['bottom', 'bottom_coeff'], ['bottom_coeff', 'bottom_area'],
      ['side', 'side_coeff'], ['side_coeff', 'side_pj'],
    ]) {
      expect(outputs.get(high!)! - outputs.get(low!)!).toBeGreaterThan(1e-4);
    }
  });
  it('retains the unsupported model boundaries', () => {
    for (const field of [{CJO: 1e-12}, {CJSW: 1e-12}, {TT: 1e-9}, {RSW: 1}, {LEVEL: 2}]) {
      expect(() => new Diode('D1', [0, -1], { JTUN: 1e-6, ...field })).toThrow();
      expect(() => new Diode('D1', [0, -1], { JTUNSW: 1e-6, ...field })).toThrow();
    }
    expect(() => new Diode('D1', [0, -1], { JTUN: 1e-6 }, false, { THERMAL: 1 })).toThrow();
  });
});
