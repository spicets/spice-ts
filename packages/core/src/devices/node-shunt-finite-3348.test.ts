import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import type { StampContext } from './device.js';
import { NodeShunt } from './node-shunt.js';

describe('direct node shunt finite conductance (#3348)', () => {
  it.each([NaN, Infinity, -Infinity, 0, -0, Number.MIN_VALUE, -Number.MIN_VALUE])(
    'rejects invalid resistance %s during construction', resistance => {
      expect(() => new NodeShunt(resistance)).toThrow(InvalidCircuitError);
    },
  );

  it.each([1000, -1000, 1e-308, -1e-308, Number.MAX_VALUE, -Number.MAX_VALUE])(
    'stamps the exact reciprocal of finite resistance %s only on voltage-node diagonals', resistance => {
      const shunt = new NodeShunt(resistance);
      const matrix = Array.from({ length: 5 }, () => Array<number>(5).fill(0));
      const ctx: StampContext = {
        numNodes: 3,
        stampG: (row, col, value) => { matrix[row][col] += value; },
        stampB: () => {}, stampC: () => {}, getVoltage: () => 0, getCurrent: () => 0,
        time: 0, dt: 0, sourceScale: 1, useDcSourceValue: false,
      };
      shunt.stamp(ctx);
      const conductance = 1 / resistance;
      expect(shunt.conductance).toBe(conductance);
      expect(matrix).toEqual([
        [conductance, 0, 0, 0, 0],
        [0, conductance, 0, 0, 0],
        [0, 0, conductance, 0, 0],
        [0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0],
      ]);
    },
  );
});
