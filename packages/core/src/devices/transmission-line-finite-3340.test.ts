import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { TransmissionLine, type TransmissionLineInitialConditions } from './transmission-line.js';

const create = (
  impedance = 50,
  delay = 1e-9,
  ic?: TransmissionLineInitialConditions,
  rel = 1,
  abs = 1,
) => new TransmissionLine('T1', [0, -1, 1, -1], 0, 1, impedance, delay, ic, rel, abs);

describe('lossless transmission line finite constructor inputs (#3340)', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    const inputs: Array<[string, () => TransmissionLine]> = [
      ['impedance', () => create(value)],
      ['delay', () => create(50, value)],
      ['REL', () => create(50, 1e-9, undefined, value)],
      ['ABS', () => create(50, 1e-9, undefined, 1, value)],
      ...([0, 1, 2, 3] as const).map(index => {
        const ic: [number, number, number, number] = [1, 2, 3, 4];
        ic[index] = value;
        return [`IC[${index}]`, () => create(50, 1e-9, ic)] as [string, () => TransmissionLine];
      }),
    ];
    it.each(inputs)('rejects nonfinite %s', (_field, construct) => {
      expect(construct).toThrow(InvalidCircuitError);
      try { construct(); } catch (error) {
        expect(error).toMatchObject({ code: 'INVALID_CIRCUIT' });
      }
    });
  }

  it('preserves omitted defaults and explicit finite signed and zero values', () => {
    const omitted = new TransmissionLine('T1', [0, -1, 1, -1], 0, 1, 50, 1e-9);
    const explicit = create(50, 1e-9, undefined, 1, 1);
    expect([omitted.relativeTolerance, omitted.absoluteTolerance]).toEqual([1, 1]);
    expect([explicit.relativeTolerance, explicit.absoluteTolerance]).toEqual([1, 1]);
    expect(() => create(0, -1, [-1, 0, 1, -2], -1, 0)).not.toThrow();
    expect(() => create(-50, 0, [0, 0, 0, 0], 0, -1)).not.toThrow();
  });
});
