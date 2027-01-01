import { describe, expect, it } from 'vitest';
import { LinearReactiveTruncation } from './transient-reactive-truncation.js';
import { TransientChargeState } from '../devices/charge-state.js';
import { Inductor } from '../devices/inductor.js';
import { MutualInductor } from '../devices/mutual-inductor.js';
import type { ChargeIntegration, ChargeTruncation } from '../devices/device.js';

function closeRelative(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  if (expected === 0) expect(actual).toBe(0);
  else expect(Math.abs((actual - expected) / expected)).toBeLessThan(1e-12);
}

describe('coupled inductor adaptive flux history #3375', () => {
  it.each([
    { name: 'large positive', a: 1e200, b: 1e200, k: 0.5, m: 5e199, ia: 1, ib: 1 },
    { name: 'large zero', a: 1e200, b: 1e200, k: 0, m: 0, ia: 1, ib: 1 },
    { name: 'subnormal product', a: 1e-160, b: 1e-160, k: 0.5, m: 5e-161, ia: 1, ib: 1 },
    { name: 'tiny negative', a: 1e-200, b: 1e-200, k: -0.5, m: -5e-201, ia: 1, ib: 1 },
    { name: 'mixed signed', a: 1e200, b: 1e-200, k: -0.5, m: -0.5, ia: 1e-200, ib: 1 },
    { name: 'ordinary', a: 4, b: 9, k: 0.5, m: 3, ia: 1, ib: 1 },
  ])('$name', ({ a, b, k, m, ia, ib }) => {
    const l1 = new Inductor('L1', [0, -1], 0, a);
    const l2 = new Inductor('L2', [0, -1], 1, b);
    const tracker = new LinearReactiveTruncation([l1, l2, new MutualInductor('K1', l1, l2, k)], 1);
    // Observe the existing public state API without adding a production export.
    const state = (tracker as unknown as { state: TransientChargeState }).state;
    const reference = new TransientChargeState(2);
    const integration: ChargeIntegration = { method: 'euler', dt: 1 };
    const truncation: ChargeTruncation = { deltas: [1, 1, 1], reltol: 1e-3, abstol: 1e-250, chgtol: 1e-250, trtol: 7 };
    const points = [[1, 2], [2, 1], [4, 3], [3, 5], [7, 2]];
    for (let n = 0; n < points.length; n++) {
      const [x, y] = points[n];
      const solution = new Float64Array([0, ia * x, ib * y]);
      const expected = new Float64Array([a * ia * x + m * ib * y, b * ib * y + m * ia * x]);
      if (n > 0) {
        reference.begin(integration);
        const bound = reference.truncationTimestepAll(truncation, expected);
        const actual = tracker.timestep(solution, integration, truncation);
        if (n >= 2) {
          expect(Number.isFinite(bound)).toBe(true);
          closeRelative(actual, bound);
        }
        reference.begin(integration);
      }
      tracker.accept(solution, n === 0 ? undefined : integration);
      reference.acceptAll(expected);
      for (let i = 0; i < 2; i++) {
        closeRelative(state.predictedCharge(i, 0), expected[i]);
        closeRelative(state.acceptedChargeCurrent(i), reference.acceptedChargeCurrent(i));
      }
    }
  });
});
