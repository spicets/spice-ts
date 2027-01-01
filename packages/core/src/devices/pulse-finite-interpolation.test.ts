import { describe, expect, it } from 'vitest';
import { evaluatePulse } from './voltage-source.js';
import type { PulseSource } from '../types.js';

const extreme: PulseSource = {
  type: 'pulse', v1: -1e308, v2: 1e308, delay: 0, rise: 1, width: 1, fall: 1, period: 4,
};

describe('finite PULSE interpolation', () => {
  it('preserves the finite midpoint of a rising edge', () => {
    expect(evaluatePulse(extreme, 0.5)).toBe(0);
  });

  it('preserves the finite midpoint of a falling edge', () => {
    expect(evaluatePulse(extreme, 2.5)).toBe(0);
  });
});
