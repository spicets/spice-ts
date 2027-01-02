import { describe, expect, it } from 'vitest';
import { CurrentSource } from './devices/current-source.js';
import { evaluateExp, VoltageSource } from './devices/voltage-source.js';
import type { ExpSource } from './types.js';

function values(wave: ExpSource, time: number): number[] {
  return [
    evaluateExp(wave, time),
    new VoltageSource('V1', [0, -1], 0, wave).getVoltageAtTime(time),
    new CurrentSource('I1', [0, -1], wave).getCurrentAtTime(time),
  ];
}

function relative(actual: number, expected: number): void {
  expect(actual).not.toBe(0);
  expect(Math.abs((actual - expected) / expected)).toBeLessThanOrEqual(1e-14);
}

describe('EXP numerical stability', () => {
  it('resolves a tiny rise through both source types', () => {
    const wave: ExpSource = { type: 'exp', v1: 0, v2: 1, td1: 0, tau1: 1, td2: 2, tau2: 1 };
    for (const value of values(wave, 1e-20)) relative(value, -Math.expm1(-1e-20));
  });

  it('resolves a tiny return after the initial transition', () => {
    const wave: ExpSource = { type: 'exp', v1: 1, v2: 0, td1: 0, tau1: 0.001, td2: 1, tau2: 1 };
    const time = 1 + 1e-12;
    for (const value of values(wave, time)) relative(value, -Math.expm1(-(time - 1)));
  });

  it('retains the exponentially small falling tail', () => {
    const wave: ExpSource = { type: 'exp', v1: 0, v2: 1, td1: 0, tau1: 1, td2: 1, tau2: 1 };
    for (const value of values(wave, 50)) relative(value, Math.exp(-49) * -Math.expm1(-1));
  });

  describe.each([
    ['evaluator', (wave: ExpSource, time: number) => evaluateExp(wave, time)],
    ['voltage source', (wave: ExpSource, time: number) => new VoltageSource('V1', [0, -1], 0, wave).getVoltageAtTime(time)],
    ['current source', (wave: ExpSource, time: number) => new CurrentSource('I1', [0, -1], wave).getCurrentAtTime(time)],
  ])('%s', (_name, evaluate) => {
    it('retains the tail when the rise exponent overflows', () => {
      const wave: ExpSource = { type: 'exp', v1: 0, v2: 1e300, td1: 0, tau1: 1e-308, td2: 1, tau2: 1 };
      relative(evaluate(wave, 50), 1e300 * Math.exp(-49));
    });

    it('retains the tail when the fall exponent overflows', () => {
      const wave: ExpSource = { type: 'exp', v1: 0, v2: 1e300, td1: 0, tau1: 1, td2: 1, tau2: 1e-308 };
      relative(evaluate(wave, 50), -1e300 * Math.exp(-50));
    });

    it('retains a scaled tail when the exponential alone underflows', () => {
      const wave: ExpSource = { type: 'exp', v1: 0, v2: 1e300, td1: 0, tau1: 1e-308, td2: 1, tau2: 1 };
      relative(evaluate(wave, 751), 1.9016849634750064e-26);
    });

    it('retains a negative scaled tail when the exponential alone underflows', () => {
      const wave: ExpSource = { type: 'exp', v1: 0, v2: 1e300, td1: 1, tau1: 1, td2: 1, tau2: 1e-308 };
      relative(evaluate(wave, 751), -1.9016849634750064e-26);
    });

    it('retains the difference between two underflowing exponentials', () => {
      const wave: ExpSource = { type: 'exp', v1: 0, v2: 1e300, td1: 0, tau1: 1, td2: 1, tau2: 1 };
      relative(evaluate(wave, 751), 1.2020941618276864e-26);
    });

    it('returns the baseline when both exponents overflow', () => {
      const wave: ExpSource = { type: 'exp', v1: 0, v2: 1e300, td1: 0, tau1: 1e-308, td2: 1, tau2: 1e-308 };
      expect(evaluate(wave, 50)).toBe(0);
    });
  });

  it('interpolates opposite extreme endpoints without overflow', () => {
    const wave: ExpSource = { type: 'exp', v1: -1e308, v2: 1e308, td1: 0, tau1: 1, td2: 100, tau2: 1 };
    for (const time of [0.1, Math.LN2, 1, 100, 101, 110]) {
      const a = Math.exp(-time);
      const b = time <= 100 ? 1 : Math.exp(-(time - 100));
      const expected = 1e308 * ((b - a) * 2 - 1);
      for (const value of values(wave, time)) {
        expect(Number.isFinite(value)).toBe(true);
        expect(Math.abs(value)).toBeLessThanOrEqual(1e308);
        expect(Math.abs(value / 1e308 - expected / 1e308)).toBeLessThanOrEqual(1e-14);
      }
    }
  });

  it('retains default and zero timestep boundary behavior', () => {
    const wave: ExpSource = { type: 'exp', v1: 1, v2: 2 };
    expect(evaluateExp(wave, 0)).toBe(1);
    expect(evaluateExp(wave, 1)).toBe(1);
    expect(evaluateExp(wave, 0.5, 1)).toBe(1);
    expect(evaluateExp(wave, 1, 1)).toBe(1);
    expect(evaluateExp(wave, 2, 1)).toBeCloseTo(2 - Math.exp(-1), 15);
  });
});
