import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { MNAAssembler } from '../mna/assembler.js';
import { CCCS } from './cccs.js';
import { CCVS } from './ccvs.js';
import { VCCS } from './vccs.js';
import { VCVS } from './vcvs.js';

const factories = [
  ['G', (gain: number, nodes: number[]) => new VCCS('G1', nodes, gain)],
  ['E', (gain: number, nodes: number[]) => new VCVS('E1', nodes, 0, gain)],
  ['F', (gain: number, nodes: number[]) => new CCCS('F1', nodes, 1, gain)],
  ['H', (gain: number, nodes: number[]) => new CCVS('H1', nodes, 1, 0, gain)],
] as const;

describe('linear controlled-source finite gain (#3334)', () => {
  for (const [kind, create] of factories) {
    it.each([NaN, Infinity, -Infinity])(`${kind} rejects nonfinite gain %s in its constructor`, (gain) => {
      const construct = () => create(gain, [0, 1, 2, 3]);
      expect(construct).toThrow(InvalidCircuitError);
      expect(construct).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    });

    it.each([-2, 0, 3])(`${kind} stamps finite gain %s identically for DC and AC including ground`, (gain) => {
      for (const nodes of [[0, 1, 2, 3], [0, -1, 2, -1]]) {
        const device = create(gain, nodes);
        const dc = new MNAAssembler(4, 2);
        const ac = new MNAAssembler(4, 2);
        device.stamp(dc.getStampContext());
        device.stampAC(ac.getStampContext(), 1000);
        const expected = Array.from({ length: 6 }, () => Array<number>(6).fill(0));
        const add = (row: number, col: number, value: number) => {
          if (row >= 0 && col >= 0) expected[row][col] += value;
        };
        const [p, n, cp, cn] = nodes;
        if (kind === 'G') {
          add(p, cp, gain); add(p, cn, -gain); add(n, cp, -gain); add(n, cn, gain);
        } else if (kind === 'F') {
          add(p, 5, gain); add(n, 5, -gain);
        } else {
          add(p, 4, 1); add(n, 4, -1); add(4, p, 1); add(4, n, -1);
          if (kind === 'E') { add(4, cp, -gain); add(4, cn, gain); }
          else add(4, 5, -gain);
        }
        for (let row = 0; row < 6; row++) {
          for (let col = 0; col < 6; col++) {
            expect(dc.G.get(row, col)).toBe(expected[row][col]);
            expect(ac.G.get(row, col)).toBe(expected[row][col]);
          }
        }
      }
    });
  }
});
