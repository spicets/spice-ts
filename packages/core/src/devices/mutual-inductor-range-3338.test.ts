import { describe, expect, it } from 'vitest';
import type { StampContext } from './device.js';
import { Inductor } from './inductor.js';
import { MutualInductor } from './mutual-inductor.js';

describe('mutual inductance dynamic range (#3338)', () => {
  it.each([
    [1e200, 1e200, 0.5, 5e199],
    [1e-200, 1e-200, 0.5, 5e-201],
    [1e200, 1e-200, 0.5, 0.5],
    [1e-200, 1e200, -0.5, -0.5],
    [1e200, 1e200, 0, 0],
    [1e200, 1e200, 1e-200, 1],
    [1e-200, 1e-200, 1e-100, 1e-300],
  ])('stamps finite symmetric mutual inductance for %s, %s, k=%s', (a, b, k, expected) => {
    const l1 = new Inductor('L1', [0, -1], 0, a);
    const l2 = new Inductor('L2', [1, -1], 1, b);
    const stamps: [number, number, number][] = [];
    const ctx: StampContext = {
      numNodes: 2, time: 0, dt: 0, sourceScale: 1, useDcSourceValue: false,
      stampC: (row, col, value) => stamps.push([row, col, value]),
      stampG: () => {}, stampB: () => {}, getVoltage: () => 0, getCurrent: () => 0,
    };
    new MutualInductor('K1', l1, l2, k).stampDynamic(ctx);
    expect(stamps).toHaveLength(2);
    expect(stamps.map(([row, col]) => [row, col])).toEqual([[2, 3], [3, 2]]);
    for (const [, , value] of stamps) {
      expect(Number.isFinite(value)).toBe(true);
      if (expected === 0) expect(Math.abs(value)).toBe(0);
      else expect(Math.abs((value + expected) / expected)).toBeLessThan(1e-14);
    }
  });
});
