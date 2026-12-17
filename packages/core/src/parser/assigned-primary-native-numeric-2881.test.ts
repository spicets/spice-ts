import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parsePassiveElement } from './passive-parser.js';

// Self-authored circuit, MIT. Vectors: ngspice-47, identical decks, 100/200/300 Hz.
const deck = (element: string) => `assigned passive\nV1 in 0 DC 0 AC 1\nR1 in out 1k\n${element}\n.ac lin 3 100 300\n.end`;
const nearComplex = (actual: { magnitude: number; phase: number }, [re, im]: readonly [number, number]) => {
  const angle = actual.phase * Math.PI / 180;
  const error = Math.hypot(actual.magnitude * Math.cos(angle) - re, actual.magnitude * Math.sin(angle) - im);
  expect(error).toBeLessThanOrEqual(Math.hypot(re, im) > 1e-12 ? Math.hypot(re, im) * 1e-5 : 1e-12);
};

describe('assigned primary passive values (#2881)', () => {
  it('preserves the model-first capacitor leading value over a later assignment', async () => {
    const netlist = deck('C1 out 0 CMOD 2u C=1u\n.model CMOD C')
      .replace('.ac lin 3 100 300', '.ac lin 1 100 100');
    const result = await simulate(netlist);
    nearComplex(result.ac!.voltage('out')[0], [0.3877266, -0.487232]);
  });

  it('matches the exact single-frequency public deck', async () => {
    const single = deck('C1 out 0 C=1u2').replace('.ac lin 3 100 300', '.ac lin 1 100 100');
    const result = await simulate(single);
    nearComplex(result.ac!.voltage('out')[0], [0.7169568, -0.450477]);
  });

  it('matches ngspice voltage and current for C=1u2 and canonical 1u at three frequencies', async () => {
    const literal = (await simulate(deck('C1 out 0 C=1u2'))).ac!;
    const canonical = (await simulate(deck('C1 out 0 C=1u'))).ac!;
    const voltage = [[0.7169568, -0.450477], [0.3877266, -0.487232], [0.2196326, -0.413998]] as const;
    const current = [[-0.000283043, -0.000450477], [-0.000612273, -0.000487232], [-0.000780367, -0.000413998]] as const;
    for (let i = 0; i < 3; i++) {
      nearComplex(literal.voltage('out')[i], voltage[i]);
      nearComplex(literal.current('V1')[i], current[i]);
      nearComplex(canonical.voltage('out')[i], voltage[i]);
      nearComplex(canonical.current('V1')[i], current[i]);
    }
  });

  it('matches ngspice for assigned inductance', async () => {
    const result = (await simulate(deck('L1 out 0 L=1m2'))).ac!;
    const canonical = (await simulate(deck('L1 out 0 L=1m'))).ac!;
    const voltage = [[3.947840e-7, 6.283183e-4], [1.579134e-6, 1.256635e-3], [3.553045e-6, 1.884949e-3]] as const;
    const current = [[-1e-3, 6.283183e-7], [-9.99998e-4, 1.256635e-6], [-9.99996e-4, 1.884949e-6]] as const;
    for (let i = 0; i < 3; i++) {
      nearComplex(result.voltage('out')[i], voltage[i]);
      nearComplex(result.current('V1')[i], current[i]);
      nearComplex(canonical.voltage('out')[i], voltage[i]);
      nearComplex(canonical.current('V1')[i], current[i]);
    }
  });

  it('uses native assignment semantics in first and later positions', () => {
    for (const [kind, key] of [['C', 'C'], ['C', 'CAP'], ['L', 'L']] as const) {
      for (const prefix of [[], ['2u'], ['M=1']]) {
        expect(parsePassiveElement([`${kind}1`, 'n', '0', ...prefix, `${key}=1k5`], 3, kind).value).toBe(1000);
        expect(parsePassiveElement([`${kind}1`, 'n', '0', ...prefix, `${key}=1e2mil`], 3, kind).value).toBeCloseTo(0.00254, 12);
      }
    }
  });

  it('reports the original subcircuit line for an unsupported inductor assignment', async () => {
    const netlist = 'subcircuit diagnostic\n.subckt cell p n\nL1 p n IND=1m2\n.ends\nX1 in 0 cell\nV1 in 0 1\n.op\n.end';
    await expect(simulate(netlist)).rejects.toMatchObject({
      line: 3,
      context: 'L1 p n IND=1m2',
    });
  });

  it('retains positional RKM and rejects unsupported IND assignment', () => {
    expect(parsePassiveElement(['C1', 'n', '0', '1u2'], 3, 'C').value).toBe(1.2e-6);
    expect(parsePassiveElement(['L1', 'n', '0', '1k5'], 3, 'L').value).toBe(1500);
    expect(() => parse('bad\nL1 n 0 IND=1m2\n.end')).toThrow();
  });
});
