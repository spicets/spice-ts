import { describe, expect, it, vi } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import type { SourceWaveform } from '../types.js';
import { CurrentSource } from './current-source.js';
import type { StampContext } from './device.js';

function context(sourceScale: number, useDcSourceValue = true): StampContext {
  return {
    stampB: vi.fn(), stampG: vi.fn(), stampC: vi.fn(),
    getVoltage: () => 0, getCurrent: () => 0,
    time: 0, dt: 0, numNodes: 2, sourceScale, useDcSourceValue,
  };
}

describe('finite scaled current source DC loads', () => {
  it.each([2, -2])('preserves %s A after intermediate overflow', value => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value }, undefined, 1e308);
    const ctx = context(1e-308);
    source.stamp(ctx);
    expect(Math.abs((source.lastCurrent! - value) / value)).toBeLessThan(1e-14);
    expect(ctx.stampB).toHaveBeenNthCalledWith(1, 0, -source.lastCurrent!);
    expect(ctx.stampB).toHaveBeenNthCalledWith(2, 1, source.lastCurrent);
  });

  it('produces zero when an overflowing intermediate is scaled by zero', () => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value: 2 }, undefined, 1e308);
    source.stamp(context(0));
    expect(source.lastCurrent).toBe(0);
  });

  it('preserves an underflowed intermediate when the final value is representable', () => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value: 1e-200 }, undefined, 1e-200);
    source.stamp(context(1e308));
    expect(source.lastCurrent! / 1e-92).toBeCloseTo(1, 14);
  });

  it.each([
    { type: 'ac', magnitude: 1, phase: 0, dc: 2 },
    { type: 'pulse', v1: 1, v2: 3, delay: 0, rise: 1, fall: 1, width: 2, period: 6, dc: 2 },
  ] satisfies SourceWaveform[])('scales the selected DC component of $type', waveform => {
    const source = new CurrentSource('I1', [0, 1], waveform, undefined, 1e308);
    source.stamp(context(1e-308));
    expect(source.lastCurrent! / 2).toBeCloseTo(1, 14);
  });

  it.each([NaN, Infinity, -Infinity])('rejects nonfinite source scale %s without mutation', scale => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value: 0 });
    source.stamp(context(1));
    const ctx = context(scale);
    expect(() => source.stamp(ctx)).toThrow(InvalidCircuitError);
    expect(source.lastCurrent).toBe(0);
    expect(ctx.stampB).not.toHaveBeenCalled();
  });

  it('rejects a genuinely overflowing load without mutation', () => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value: 1 }, undefined, 1e308);
    source.stamp(context(1));
    source.waveform = { type: 'dc', value: 2 };
    const ctx = context(1);
    expect(() => source.stamp(ctx)).toThrow(InvalidCircuitError);
    expect(source.lastCurrent).toBe(1e308);
    expect(ctx.stampB).not.toHaveBeenCalled();
  });
});
