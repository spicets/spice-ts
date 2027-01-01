import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { resolveCapacitorModel, resolveCapacitance, resolveInductorModel, resolveInductance } from './passive-model.js';

const invalid = [NaN, Infinity, -Infinity];
const resolvers = [
  { name: 'capacitor model', resolve: resolveCapacitorModel, type: 'C', fallbacks: ['CAP'] },
  { name: 'capacitance', resolve: resolveCapacitance, type: 'C', fallbacks: ['CAP'] },
  { name: 'inductor model', resolve: resolveInductorModel, type: 'L', fallbacks: ['IND', 'L'] },
  { name: 'inductance', resolve: resolveInductance, type: 'L', fallbacks: ['IND', 'L'] },
];

function expectInvalid(fn: () => unknown) {
  expect(fn).toThrow(InvalidCircuitError);
  expect(fn).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
}

describe.each(resolvers)('$name finite primary inputs', ({ resolve, type, fallbacks }) => {
  it.each(invalid)('rejects primary value %s', (value) => {
    expectInvalid(() => resolve(value, undefined));
  });

  it.each(['SCALE', 'M'])('rejects nonfinite active %s', (key) => {
    for (const value of invalid) {
      expectInvalid(() => resolve(1e-6, undefined, { [key]: value }));
      expectInvalid(() => resolve(1e-6, { name: 'model', type, params: { [key]: value } }));
    }
  });

  it.each(fallbacks)('rejects nonfinite active %s fallback', (key) => {
    for (const value of invalid) {
      expectInvalid(() => resolve(undefined, { name: 'model', type, params: { [key]: value } }));
      expectInvalid(() => resolve(undefined, undefined, { [key]: value }));
    }
  });

  it('ignores shadowed fallbacks and model scaling', () => {
    for (const value of invalid) {
      const params = Object.fromEntries(fallbacks.map((key) => [key, value]));
      expect(resolve(2, { name: 'model', type, params: { ...params, SCALE: value, M: value } }, { SCALE: 2, M: 1 }).value).toBe(4);
      if (type === 'L') expect(resolve(undefined, { name: 'model', type, params: { IND: 2, L: value } }).value).toBe(2);
    }
  });
});

it('preserves finite signed and zero values, multiplicity, and the parallel-resistance sentinel', () => {
  for (const value of [-2, 0, 3]) {
    expect(resolveCapacitorModel(value, undefined, { SCALE: -2, M: 0 }).value).toBe(value * -2 * 0);
    expect(resolveInductorModel(value, undefined, { SCALE: -2, M: 0 }).value).toBe(value * -2);
    expect(resolveCapacitorModel(value, undefined).parallelResistance).toBe(Infinity);
    expect(resolveInductorModel(value, undefined).parallelResistance).toBe(Infinity);
  }
});
