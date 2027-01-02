import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { Diode } from './diode.js';
import { UnsupportedModelParameterError } from '../errors.js';
import type { StampContext } from './device.js';

const oracle: Array<{ name: string; deck: string; sha256: string; samples: number[][] }> =
  JSON.parse(readFileSync(new URL('./diode-tunneling-depletion-transient-oracle.json', import.meta.url), 'utf8'));

function interpolate(times: ArrayLike<number>, values: ArrayLike<number>, time: number): number {
  let index = 0;
  while (index < times.length - 2 && times[index + 1]! < time) index++;
  const fraction = (time - times[index]!) / (times[index + 1]! - times[index]!);
  return values[index]! + fraction * (values[index + 1]! - values[index]!);
}

describe('diode tunneling with depletion transient', () => {
  for (const reference of oracle) {
    it(`matches ngspice-47 ${reference.name}`, async () => {
      expect(createHash('sha256').update(reference.deck).digest('hex')).toBe(reference.sha256);
      expect(reference.samples.length).toBeGreaterThan(100);
      const tran = (await simulate(reference.deck)).transient!;
      expect(tran.time[0]!).toBeLessThanOrEqual(reference.samples[0]![0]!);
      expect(tran.time[tran.time.length - 1]! + 1e-20).toBeGreaterThanOrEqual(reference.samples[reference.samples.length - 1]![0]!);
      const actual = [tran.voltage('out'), tran.current('V1')];
      const metrics = actual.map((values, channel) => {
        const expected = reference.samples.map(row => row[channel + 1]!);
        const errors = reference.samples.map((row, i) => Math.abs(interpolate(tran.time, values, row[0]!) - expected[i]!));
        const peak = Math.max(channel === 0 ? 1e-6 : 1e-10, ...expected.map(Math.abs));
        return { max: Math.max(...errors), rms: Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length), peak };
      });
      console.info(JSON.stringify({name: reference.name, count: reference.samples.length, voltage: metrics[0], current: metrics[1]}));
      expect(metrics[0]!.max).toBeLessThan(1e-3);
      expect(metrics[0]!.rms).toBeLessThan(1e-3);
      expect(metrics[1]!.max).toBeLessThan(1e-6);
      expect(metrics[1]!.rms).toBeLessThan(1e-6);
      for (const metric of metrics) {
        expect(metric.max / metric.peak).toBeLessThanOrEqual(0.01);
        expect(metric.rms / metric.peak).toBeLessThanOrEqual(0.002);
      }
    });
  }
  it('distinguishes charge and geometry and repeats deterministically', async () => {
    const values = new Map<string, number>();
    for (const reference of oracle) {
      const first = (await simulate(reference.deck)).transient!;
      const second = (await simulate(reference.deck)).transient!;
      expect(Array.from(first.time)).toEqual(Array.from(second.time));
      expect(Array.from(first.voltage('out'))).toEqual(Array.from(second.voltage('out')));
      values.set(reference.name, interpolate(first.time, first.voltage('out'), 3e-9));
    }
    for (const [low, high] of [['nocharge', 'combined'], ['bottom', 'area'], ['side', 'perimeter']]) {
      expect(values.get(high!)! - values.get(low!)!).toBeGreaterThan(1e-3);
    }
  });
  it('keeps unsupported charge, resistance, thermal and AC combinations typed', async () => {
    for (const tunnel of [{ JTUN: 1e-6 }, { JTUNSW: 1e-6 }]) {
      for (const unsupported of [{ TT: 1e-9 }, { RS: 1 }, { RSW: 1 }, { LEVEL: 2 }]) {
        expect(() => new Diode('D1', [0, -1], { ...tunnel, CJO: 1e-12, ...unsupported })).toThrow(UnsupportedModelParameterError);
      }
      expect(() => new Diode('D1', [0, -1], { ...tunnel, CJO: 1e-12 }, false, { THERMAL: 1 })).toThrow(UnsupportedModelParameterError);
    }
    const deck = oracle.find(row => row.name === 'combined')!.deck.replace('.tran 0.1n 12n', '.ac lin 2 1k 2k');
    await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  for (const tunnel of ['JTUN', 'JTUNSW']) {
    it(`rejects compiled depletion transient with ${tunnel} and original series resistance`, async () => {
      const deck = oracle.find(row => row.name === 'baseline')!.deck
        .replace('JTUN=0 JTUNSW=0', `${tunnel}=1e-6`)
        .replace(' CJO=', ' RS=10 CJO=');
      await expect(simulate(deck)).rejects.toBeInstanceOf(UnsupportedModelParameterError);
    });
  }
  it('conserves depletion charge with tunneling and resets accepted history', () => {
    const diode = new Diode('D1', [0, -1], { CJO: 2, M: 0, VJ: 1, JTUN: 1e-6 });
    let voltage = -1, conductance = 0, rhs = 0;
    const ctx: StampContext = {
      stampG: (_row, _col, value) => { conductance += value; },
      stampB: (_row, value) => { rhs += value; },
      stampC: () => {}, getVoltage: () => voltage, getCurrent: () => 0,
      time: 0, dt: 1, numNodes: 1, sourceScale: 1, useDcSourceValue: false,
    };
    const run = () => {
      voltage = -1; diode.acceptTransientStep(ctx);
      voltage = -2; diode.stamp(ctx); conductance = 0; rhs = 0;
      diode.stampTransientCharge(ctx, { method: 'euler', dt: 1 });
      return conductance * voltage - rhs;
    };
    expect(run()).toBeCloseTo(-2, 12);
    diode.resetTransient();
    voltage = -2; diode.stamp(ctx); conductance = 0; rhs = 0;
    diode.stampTransientCharge(ctx, { method: 'euler', dt: 1 });
    expect(conductance * voltage - rhs).toBeCloseTo(0, 12);
    expect(run()).toBeCloseTo(-2, 12);
  });
});
