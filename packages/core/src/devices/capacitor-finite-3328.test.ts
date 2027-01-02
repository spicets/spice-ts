import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { MNAAssembler } from '../mna/assembler.js';
import { Capacitor, capacitorCapacitanceRevision } from './capacitor.js';

function stamp(cap: Capacitor): number[] {
  const asm = new MNAAssembler(2, 0);
  cap.stampDynamic(asm.getStampContext());
  return [asm.C.get(0, 0), asm.C.get(0, 1), asm.C.get(1, 0), asm.C.get(1, 1)];
}

function expectInvalid(fn: () => void): void {
  expect(fn).toThrow(InvalidCircuitError);
  expect(fn).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
}

describe('capacitor active capacitance validation (#3328)', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    it(`rejects construction with ${value} without revising cached values`, () => {
      const revision = capacitorCapacitanceRevision();
      expectInvalid(() => { new Capacitor('C1', [0, 1], value); });
      expect(capacitorCapacitanceRevision()).toBe(revision);
    });

    for (const method of ['property', 'setParameter'] as const) {
      it(`rejects ${value} through ${method} atomically`, () => {
        const cap = new Capacitor('C1', [0, 1], 2);
        const before = stamp(cap);
        const revision = capacitorCapacitanceRevision();
        expectInvalid(() => {
          if (method === 'property') cap.capacitance = value;
          else cap.setParameter(value);
        });
        expect(cap.capacitance).toBe(2);
        expect(cap.getParameter()).toBe(2);
        expect(capacitorCapacitanceRevision()).toBe(revision);
        expect(stamp(cap)).toEqual(before);
      });
    }
  }

  it('accepts signed and zero values and increments revision once per write', () => {
    let revision = capacitorCapacitanceRevision();
    const cap = new Capacitor('C1', [0, 1], -2, undefined, NaN, Infinity, -Infinity);
    expect(capacitorCapacitanceRevision()).toBe(++revision);
    for (const value of [-1, 0, 3]) {
      cap.capacitance = value;
      expect(capacitorCapacitanceRevision()).toBe(++revision);
      expect(cap.getParameter()).toBe(value);
      expect(stamp(cap)).toEqual([value, -value + 0, -value + 0, value]);
      cap.setParameter(value);
      expect(capacitorCapacitanceRevision()).toBe(++revision);
    }
  });
});
