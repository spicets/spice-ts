import { describe, expect, it } from 'vitest';
import { CurrentSource } from './devices/current-source.js';
import type { StampContext } from './devices/device.js';
import { evaluatePwl, VoltageSource } from './devices/voltage-source.js';
import type { PWLSource } from './types.js';

function expectValue(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  if (expected === 0) expect(Math.abs(actual)).toBe(0);
  else expect(Math.abs((actual - expected) / expected)).toBeLessThan(1e-14);
}

describe('PWL extreme interpolation', () => {
  it.each([-1, 1])('interpolates and stamps extreme endpoints in direction %i', direction => {
    const waveform: PWLSource = { type: 'pwl', points: [
      { time: 0, value: direction * 1e308 }, { time: 1, value: -direction * 1e308 },
    ] };
    const voltage = new VoltageSource('V1', [0, -1], 0, waveform);
    const current = new CurrentSource('I1', [0, -1], waveform);
    for (const [time, expected] of [
      [0, direction * 1e308], [0.25, direction * 5e307], [0.5, 0],
      [0.75, -direction * 5e307], [1, -direction * 1e308],
    ]) {
      const stamps: number[] = [];
      const ctx: StampContext = {
        time, dt: 0.1, numNodes: 1, sourceScale: 1, useDcSourceValue: false,
        stampG: () => {}, stampC: () => {}, stampB: (_row, value) => { stamps.push(value); },
        getVoltage: () => 0, getCurrent: () => 0,
      };
      expectValue(evaluatePwl(waveform, time), expected);
      voltage.stamp(ctx);
      current.stamp(ctx);
      expectValue(stamps[0], expected);
      expectValue(stamps[1], -expected);
      if (time === 0 || time === 1) expect(evaluatePwl(waveform, time)).toBe(expected);
    }
  });

  it.each([
    [2, 6, 3], [1e308, 1.4e308, 1.1e308], [-2, 2, -1],
    [1e-310, 5e-310, 2e-310],
  ])('preserves ordinary interpolation from %s to %s', (left, right, expected) => {
    const waveform: PWLSource = { type: 'pwl', points: [
      { time: 0, value: left }, { time: 1, value: right },
    ] };
    expectValue(evaluatePwl(waveform, 0.25), expected);
  });

  it('preserves holds, duplicate-time final-wins, delay, and repeat', () => {
    const waveform: PWLSource = { type: 'pwl', delay: 2, repeat: 1, points: [
      { time: 0, value: -1e308 }, { time: 1, value: 1e308 },
      { time: 1, value: -1e308 }, { time: 2, value: 1e308 },
    ] };
    expect(evaluatePwl(waveform, 0)).toBe(-1e308);
    expect(evaluatePwl(waveform, 3)).toBe(-1e308);
    expectValue(evaluatePwl(waveform, 3.5), 0);
    expectValue(evaluatePwl(waveform, 4.5), 0);
    const held: PWLSource = { type: 'pwl', points: waveform.points };
    expect(evaluatePwl(held, -1)).toBe(-1e308);
    expect(evaluatePwl(held, 3)).toBe(1e308);
  });
});
