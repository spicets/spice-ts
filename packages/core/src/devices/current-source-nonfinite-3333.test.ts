import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { CurrentSource } from './current-source.js';
import type { StampContext } from './device.js';
import { TransientNoiseContext } from './transient-noise.js';

const waveform = { type: 'pulse', v1: 1, v2: 3, delay: 0, rise: 1, fall: 1, width: 2, period: 6, dc: 5, ac: { magnitude: 4, phase: 30 } } as const;

function load(source: CurrentSource, time: number, useDcSourceValue: boolean) {
  const rhs: number[] = [0, 0];
  const ctx: StampContext = {
    stampB: (row, value) => { rhs[row] += value; },
    stampG: () => {}, stampC: () => {}, getVoltage: () => 0, getCurrent: () => 0,
    time, dt: 1, numNodes: 2, sourceScale: 1, useDcSourceValue,
  };
  source.stamp(ctx);
  return { rhs, current: source.lastCurrent, ac: source.getACExcitation() };
}

describe('current source nonfinite multiplier (#3333)', () => {
  it.each([NaN, Infinity, -Infinity])('rejects constructor multiplier %s', value => {
    expect(() => new CurrentSource('I1', [0, 1], waveform, undefined, value)).toThrow(InvalidCircuitError);
    expect(() => new CurrentSource('I1', [0, 1], waveform, undefined, value)).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it.each([NaN, Infinity, -Infinity])('rejects update %s without changing loads', value => {
    const source = new CurrentSource('I1', [0, 1], waveform, undefined, 2);
    const dc = load(source, 0, true);
    const transient = load(source, 0.5, false);
    expect(() => { source.multiplier = value; }).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(source.multiplier).toBe(2);
    expect(source.lastCurrent).toBe(transient.current);
    expect(load(source, 0, true)).toEqual(dc);
    expect(load(source, 0.5, false)).toEqual(transient);
  });

  it.each([-2, 0, 2])('retains finite multiplier %s for all loads', value => {
    const source = new CurrentSource('I1', [0, 1], waveform);
    source.multiplier = value;
    const dc = load(source, 0, true);
    expect(dc.current).toBe(5 * value);
    expect(dc.rhs[0]).toBeCloseTo(-5 * value, 12);
    expect(dc.rhs[1]).toBeCloseTo(5 * value, 12);
    expect(load(source, 0.5, false).current).toBe(2 * value);
    expect(source.getACExcitation()?.magnitude).toBe(4 * value);
    expect(source.multiplier).toBe(value);
  });

  it('does not register rejected noisy sources or alter valid initialization', () => {
    const noise = { type: 'trrandom', distribution: 1, ts: 1, td: 0, param1: 1, param2: 0 } as const;
    const context = new TransientNoiseContext(123);
    expect(() => new CurrentSource('bad', [0, 1], noise, context, NaN)).toThrow(InvalidCircuitError);
    const actual = new CurrentSource('I1', [0, 1], noise, context, 2);
    const expected = new CurrentSource('I1', [0, 1], noise, new TransientNoiseContext(123), 2);
    expect(actual.acceptTransientStep).toBeDefined();
    expect(load(actual, 0, false)).toEqual(load(expected, 0, false));
    expect(load(actual, 0.5, false)).toEqual(load(expected, 0.5, false));
  });

  it('defaults multiplier to one', () => {
    expect(new CurrentSource('I1', [0, 1], waveform).multiplier).toBe(1);
  });
});
