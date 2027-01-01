import { describe, expect, it } from 'vitest';
import { MNAAssembler } from '../mna/assembler.js';
import { Resistor, resistorConductanceRevision } from './resistor.js';

const invalid = [NaN, Infinity, -Infinity];
const error = expect.objectContaining({ code: 'INVALID_CIRCUIT' });

function state(r: Resistor, branch = false) {
  const dc = new MNAAssembler(1, branch ? 1 : 0);
  const ac = new MNAAssembler(1, branch ? 1 : 0);
  r.stamp(dc.getStampContext());
  r.stampSmallSignal(ac.getStampContext());
  const n = branch ? 2 : 1;
  const values = [r.getParameter(), r.resistance, r.conductance, r.multiplier, r.scale,
    r.acResistance, r.acConductance];
  const stamps = [dc, ac].flatMap(a => Array.from({ length: n * n }, (_, i) => a.G.get(Math.floor(i / n), i % n)));
  return { values, stamps, bytes: Array.from(new Uint8Array(new Float64Array(stamps).buffer)) };
}

describe('finite direct resistor inputs (#3354)', () => {
  it.each(invalid)('rejects nonfinite constructor values %s without changing revision', value => {
    for (const [resistance, params] of [
      [1000, { multiplier: value }], [1000, { scale: value }], [1000, { acResistance: value }],
    ] as const) {
      const revision = resistorConductanceRevision();
      expect(() => new Resistor('R1', [0, -1], resistance, undefined, params)).toThrowError(error);
      expect(resistorConductanceRevision()).toBe(revision);
    }
  });

  it.each(invalid)('rejects updates atomically for %s', value => {
    for (const update of [
      (r: Resistor) => r.setParameter(value), (r: Resistor) => r.setMultiplier(value),
      (r: Resistor) => r.setScale(value), (r: Resistor) => r.setAcResistance(value),
      (r: Resistor) => { r.conductance = value; },
    ]) {
      for (const branch of [false, true]) {
        const r = new Resistor('R1', [0, -1], branch ? 0 : 1000, branch ? 0 : undefined,
          { tc1: 0.001, acResistance: 2000, multiplier: 2, scale: 3 });
        r.setTemperature(50);
        const before = state(r, branch);
        const revision = resistorConductanceRevision();
        expect(() => update(r)).toThrowError(error);
        expect(resistorConductanceRevision()).toBe(revision);
        expect(state(r, branch)).toEqual(before);
      }
    }
  });

  it('retains finite signed and zero values and the ideal-short branch', () => {
    const r = new Resistor('R1', [0, -1], 0, 0, { acResistance: 0 });
    expect(r.conductance).toBe(Infinity);
    expect(state(r, true).stamps).toEqual([0, 1, 1, 0, 0, 1, 1, 0]);
    r.setParameter(-10);
    r.setMultiplier(-2);
    r.setScale(-3);
    r.setAcResistance(-20);
    expect([r.getParameter(), r.multiplier, r.scale, r.acResistance]).toEqual([-10, -2, -3, -20]);
    r.conductance = 0;
    expect(r.conductance).toBe(0);
  });
});
