import { describe, expect, it } from 'vitest';
import { evaluateAm } from './voltage-source.js';

// Self-authored regression, MIT licensed.
describe('AM envelope overflow', () => {
  it('retains the representable carrier-modulated result', () => {
    const result = evaluateAm({ type: 'am', offset: 0, carrierAmplitude: 1e308, modulationAmplitude: 1e308, modulationFrequency: 1, carrierFrequency: 0.1 }, 0.25, 1);
    const expected = (1 + Math.sin(Math.PI / 2)) * Math.sin(Math.PI / 20) * 1e308;
    expect(result / expected).toBeCloseTo(1, 14);
  });
});
