import { describe, expect, it, vi } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import type { SourceWaveform } from '../types.js';
import { CurrentSource } from './current-source.js';
import type { StampContext } from './device.js';

function context(sourceScale = 1, useDcSourceValue = true): StampContext {
  return {
    stampB: vi.fn(), stampG: vi.fn(), stampC: vi.fn(),
    getVoltage: () => 0, getCurrent: () => 0,
    time: 0, dt: 0, numNodes: 2, sourceScale, useDcSourceValue,
  };
}

describe('current source DC finite validation (#3350)', () => {
  it.each([NaN, Infinity, -Infinity])('rejects nonfinite DC value %s at construction', value => {
    expect(() => new CurrentSource('I1', [0, 1], { type: 'dc', value })).toThrow(InvalidCircuitError);
    expect(() => new CurrentSource('I1', [0, 1], { type: 'ac', magnitude: 1, phase: 0, dc: value })).toThrow(InvalidCircuitError);
  });

  it.each([NaN, Infinity, -Infinity])('rejects mutated DC value %s without changing current or RHS', value => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value: 3 });
    source.stamp(context());
    source.waveform = { type: 'dc', value };
    const ctx = context();
    expect(() => source.stamp(ctx)).toThrow(InvalidCircuitError);
    expect(source.lastCurrent).toBe(3);
    expect(ctx.stampB).not.toHaveBeenCalled();
  });

  it('rejects a mutated explicit AC DC component atomically', () => {
    const source = new CurrentSource('I1', [0, 1], { type: 'ac', magnitude: 1, phase: 0, dc: 2 });
    source.stamp(context());
    source.waveform = { type: 'ac', magnitude: 1, phase: 0, dc: Infinity };
    const ctx = context();
    expect(() => source.stamp(ctx)).toThrow(InvalidCircuitError);
    expect(source.lastCurrent).toBe(2);
    expect(ctx.stampB).not.toHaveBeenCalled();
  });

  it('rejects overflow from finite current, multiplier, and source scale atomically', () => {
    const source = new CurrentSource('I1', [0, 1], { type: 'dc', value: 2 }, undefined, 2);
    source.stamp(context());
    source.waveform = { type: 'dc', value: Number.MAX_VALUE };
    const ctx = context(2);
    expect(() => source.stamp(ctx)).toThrow(InvalidCircuitError);
    expect(source.lastCurrent).toBe(4);
    expect(ctx.stampB).not.toHaveBeenCalled();
  });

  it('uses an explicit transient DC component only when selected', () => {
    const waveform = { type: 'pulse', v1: 1, v2: 3, delay: 0, rise: 1, fall: 1, width: 2, period: 6, dc: 5 } as const;
    const source = new CurrentSource('I1', [0, 1], waveform, undefined, 2);
    source.stamp(context(1, true));
    expect(source.lastCurrent).toBe(10);
    source.stamp(context(1, false));
    expect(source.lastCurrent).toBe(2);
    source.waveform = { ...waveform, dc: Infinity };
    const ctx = context(1, true);
    expect(() => source.stamp(ctx)).toThrow(InvalidCircuitError);
    expect(source.lastCurrent).toBe(2);
    expect(ctx.stampB).not.toHaveBeenCalled();
  });

  it.each([
    [{ type: 'dc', value: -3 }, 2, 0.5, -3],
    [{ type: 'dc', value: 0 }, 2, 1, 0],
    [{ type: 'ac', magnitude: 4, phase: 30, dc: 3 }, -2, 0.5, -3],
    [{ type: 'ac', magnitude: 4, phase: 30 }, 2, 1, 0],
  ] satisfies [SourceWaveform, number, number, number][])('preserves finite DC loads %#', (waveform, multiplier, scale, expected) => {
    const source = new CurrentSource('I1', [0, 1], waveform, undefined, multiplier);
    const ctx = context(scale);
    source.stamp(ctx);
    expect(source.lastCurrent).toBe(expected);
    expect(ctx.stampB).toHaveBeenNthCalledWith(1, 0, -expected);
    expect(ctx.stampB).toHaveBeenNthCalledWith(2, 1, expected);
  });
});
