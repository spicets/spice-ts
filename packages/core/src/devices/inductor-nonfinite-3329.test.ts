import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import type { StampContext } from './device.js';
import { Inductor } from './inductor.js';

function stamps(device: Inductor) {
  const staticStamp: number[][] = [];
  const dynamicStamp: number[][] = [];
  const ctx: StampContext = {
    stampG: (r, c, v) => { staticStamp.push([r, c, v]); },
    stampC: (r, c, v) => { dynamicStamp.push([r, c, v]); },
    stampB: () => {}, getVoltage: () => 0, getCurrent: () => 0,
    time: 0, dt: 0, numNodes: 2, sourceScale: 1, useDcSourceValue: false,
  };
  device.stamp(ctx);
  device.stampDynamic(ctx);
  return { staticStamp, dynamicStamp };
}

function rejectsInvalid(fn: () => unknown) {
  expect(fn).toThrow(InvalidCircuitError);
  expect(fn).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
}

describe('direct inductor values (#3329)', () => {
  it.each([NaN, Infinity, -Infinity])('rejects nonfinite constructor value %s', value => {
    rejectsInvalid(() => new Inductor('L1', [0, 1], 0, value));
  });

  it.each([NaN, Infinity, -Infinity])('rejects updates of %s without changing state or stamps', value => {
    const device = new Inductor('L1', [0, 1], 1, 2);
    const before = stamps(device);
    for (const update of [() => { device.inductance = value; }, () => device.setParameter(value)]) {
      rejectsInvalid(update);
      expect(device.inductance).toBe(2);
      expect(device.getParameter()).toBe(2);
      expect(device.branches).toEqual([1]);
      expect(stamps(device)).toEqual(before);
    }
  });

  it.each([-2, 0, 3])('retains finite value %s and its dynamic stamp', value => {
    const device = new Inductor('L1', [0, 1], 1, value, undefined, NaN, Infinity, -Infinity);
    expect(device.getParameter()).toBe(value);
    expect(stamps(device).dynamicStamp).toEqual([[3, 3, -value]]);
    device.inductance = value + 1;
    expect(stamps(device).dynamicStamp).toEqual([[3, 3, -(value + 1)]]);
    device.setParameter(value);
    expect(device.inductance).toBe(value);
    expect(stamps(device).dynamicStamp).toEqual([[3, 3, -value]]);
  });
});
