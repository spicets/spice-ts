import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';
import { computeTxlCoefficients } from './txl.js';

const valid = [0.001, 2.5e-7, 0, 1e-10, 0.2] as const;

describe('TXL finite setup coefficients (#3344)', () => {
  it.each([NaN, Infinity, -Infinity])('rejects %s in each supplied parameter', (value) => {
    for (let i = 0; i < valid.length; i++) {
      const args: [number, number, number, number, number] = [...valid];
      args[i] = value;
      try {
        computeTxlCoefficients(...args);
        expect.fail(`parameter ${i} accepted ${value}`);
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidCircuitError);
        expect(error).toMatchObject({ code: 'INVALID_CIRCUIT' });
      }
    }
  });

  it.each([
    [0, 1e-6, 0, -1e-12, 1],
    [0, 1e308, 0, 1e308, 1],
    [0, 1e-12, 0, 1e308, 1],
  ] as [number, number, number, number, number][])('rejects nonfinite shortcut output for %s %s %s %s %s', (...args) => {
    expect(() => computeTxlCoefficients(...args)).toThrow(InvalidCircuitError);
  });

  it('retains the finite lossless coefficients and the native inductance clamp', () => {
    const c = computeTxlCoefficients(...valid);
    expect([c.taul, c.sqtCdL, c.h1C, c.h2Aten, c.h3Aten]).toEqual([1000.0000000000001, 0.02, 0, 1, 0.02]);
    expect(c.lossless).toBe(true);
    expect(computeTxlCoefficients(0, -1, 0, 1e-12, -1)).toEqual(computeTxlCoefficients(0, 1e-12, 0, 1e-12, -1));
  });

  it('matches the existing ngspice-47 Y-line transient fixture at unchanged tolerances', async () => {
    const ref = JSON.parse(readFileSync(new URL('../analysis/fixtures/ngspice47-txl-lossless-708.json', import.meta.url), 'utf8')) as {
      deck: string; totalPoints: number; time: number[]; vb: number[]; vd: number[];
    };
    const tr = (await simulate(ref.deck)).transient!;
    expect(tr.time.length).toBe(ref.totalPoints);
    const vb = tr.voltage('b');
    const vd = tr.voltage('d');
    for (let i = 0; i < ref.totalPoints; i++) {
      expect(Math.abs(tr.time[i] - ref.time[i])).toBeLessThan(1e-21);
      expect(Math.abs(vb[i] - ref.vb[i])).toBeLessThan(1e-9);
      expect(Math.abs(vd[i] - ref.vd[i])).toBeLessThan(1e-9);
    }
  });
});
