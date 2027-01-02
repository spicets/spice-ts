import { describe, expect, it } from 'vitest';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { buildACRHS } from './ac.js';

// Self-authored resistive decks, MIT.
const deck = (kind: 'V' | 'I', phase: number) => `
${kind}1 out 0 AC 1 ${phase}
R1 out 0 1
.ac lin 1 1 1
.end
`;

function rhs(text: string) {
  return buildACRHS(parseTitleless(text).compile());
}

function expectSame(actual: Float64Array, expected: Float64Array) {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, i) => {
    expect(Number.isFinite(value)).toBe(true);
    expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(1e-12);
  });
}

describe('finite AC excitation phases', () => {
  it.each(['V', 'I'] as const)('assembles %s sources for extreme and ordinary phases', (kind) => {
    for (const phase of [1e308, -1e308, 360, -360, -45, 30]) {
      const actual = rhs(deck(kind, phase));
      const control = rhs(deck(kind, phase % 360));
      expectSame(actual.real, control.real);
      expectSame(actual.imaginary, control.imaginary);
    }
  });

  it('superposes multiple sources while preserving node and branch signs', () => {
    const circuit = (phase: number) => `
V1 source 0 AC 1 ${phase}
I1 positive negative AC 1 ${phase}
I2 negative positive AC 1 -45
R1 source 0 1
R2 positive 0 1
R3 negative 0 1
`;
    const actual = rhs(circuit(1e308));
    const control = rhs(circuit(1e308 % 360));
    expectSame(actual.real, control.real);
    expectSame(actual.imaginary, control.imaginary);
  });

  it.each(['V', 'I'] as const)('simulates %s source extreme phases like their reduced controls', async (kind) => {
    for (const phase of [1e308, -1e308]) {
      const actual = (await simulate(deck(kind, phase))).ac!.voltage('out')[0];
      const control = (await simulate(deck(kind, phase % 360))).ac!.voltage('out')[0];
      expect(Number.isFinite(actual.magnitude)).toBe(true);
      expect(Number.isFinite(actual.phase)).toBe(true);
      expect(Math.abs(actual.magnitude - control.magnitude)).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(actual.phase - control.phase)).toBeLessThanOrEqual(1e-12);
    }
  });
});
