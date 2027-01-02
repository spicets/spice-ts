import { describe, expect, it } from 'vitest';
import { Circuit } from '../circuit.js';
import { computeUICInitialSolution } from '../analysis/uic.js';
import { InvalidCircuitError } from '../errors.js';
import { Capacitor, capacitorCapacitanceRevision } from './capacitor.js';
import { Inductor } from './inductor.js';

describe('reactive device initial conditions (#3349)', () => {
  for (const ic of [NaN, Infinity, -Infinity]) {
    it(`rejects capacitor IC ${ic} before changing the capacitance revision`, () => {
      const revision = capacitorCapacitanceRevision();
      expect(() => new Capacitor('C1', [0, -1], 1, ic)).toThrow(InvalidCircuitError);
      expect(capacitorCapacitanceRevision()).toBe(revision);
    });

    it(`rejects inductor IC ${ic}`, () => {
      expect(() => new Inductor('L1', [0, -1], 0, 1, ic)).toThrow(InvalidCircuitError);
    });
  }

  for (const ic of [undefined, 0, -0, -2.5, 3.5]) {
    it(`preserves finite or omitted IC ${ic}`, () => {
      expect(new Capacitor('C1', [0, -1], 1, ic).ic).toBe(ic);
      expect(new Inductor('L1', [0, -1], 0, 1, ic).ic).toBe(ic);
    });
  }

  for (const [voltage, current] of [[-2.5, 3.5], [0, -2], [4, 0]]) {
    it(`seeds capacitor voltage ${voltage} and inductor current ${current}`, () => {
      const circuit = new Circuit();
      circuit.addCapacitor('C1', 'out', '0', 1, undefined, undefined, voltage);
      circuit.addInductor('L1', 'out', '0', 1, undefined, undefined, current);
      const compiled = circuit.compile();
      const seed = computeUICInitialSolution(compiled);
      expect(seed[compiled.nodeIndexMap.get('out')!]).toBe(voltage);
      expect(seed[compiled.nodeCount + compiled.branchNames.indexOf('L1')]).toBe(current);
    });
  }
});
