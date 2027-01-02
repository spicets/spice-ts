import { describe, expect, it } from 'vitest';
import { evaluateAm } from './voltage-source.js';
import type { AmSource } from '../types.js';

// Self-authored regression inputs, MIT licensed.
const source: AmSource = { type: 'am', offset: 0, carrierAmplitude: 1e308, modulationAmplitude: 1e308, modulationFrequency: 1, carrierFrequency: 0.1 };

describe('AM envelope overflow', () => {
  it.each([1, -1])('retains the representable carrier-modulated result for sign %s', sign => {
    const result = evaluateAm({ ...source, carrierAmplitude: sign * 1e308, modulationAmplitude: sign * 1e308 }, 0.25, 1);
    // Scale before addition to keep the independent reference finite.
    const expected = sign * ((1 + Math.sin(Math.PI / 2)) * Math.sin(Math.PI / 20)) * 1e308;
    expect(result / expected).toBeCloseTo(1, 14);
  });

  it('handles a zero carrier and preserves genuinely overflowing outputs', () => {
    expect(evaluateAm({ ...source, carrierFrequency: 0 }, 0.25, 1)).toBe(0);
    expect(evaluateAm({ ...source, carrierFrequency: 1 }, 0.25, 1)).toBe(Infinity);
    expect(evaluateAm({ ...source, carrierAmplitude: -1e308, modulationAmplitude: -1e308, carrierFrequency: 1 }, 0.25, 1)).toBe(-Infinity);
  });

  it('keeps ordinary arithmetic and offset semantics', () => {
    const ordinary = { ...source, offset: 2, carrierAmplitude: 3, modulationAmplitude: 4, modulationFrequency: 0.5, carrierFrequency: 0.25, modulationPhase: 20, carrierPhase: 30 };
    const expected = 2 + (3 + 4 * Math.sin(2 * Math.PI * 0.5 * 0.25 + 20 * Math.PI / 180)) * Math.sin(2 * Math.PI * 0.25 * 0.25 + 30 * Math.PI / 180);
    expect(evaluateAm(ordinary, 0.25, 1)).toBe(expected);
  });

  it('uses zero through TD and defaults phases, amplitudes and frequencies', () => {
    const defaults: AmSource = { type: 'am', offset: 2, carrierAmplitude: 3, delay: 0.25 };
    expect(evaluateAm(defaults, 0.2, 10)).toBe(0);
    expect(evaluateAm(defaults, 0.25, 10)).toBe(0);
    const t = 0.26 - 0.25;
    const expected = 2 + (3 + Math.sin(2 * Math.PI * 0.5 * t)) * Math.sin(2 * Math.PI * 50 * t);
    expect(evaluateAm(defaults, 0.26, 10)).toBeCloseTo(expected, 14);
  });
});
