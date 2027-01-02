import { describe, expect, it } from 'vitest';
import { evaluatePulse } from './voltage-source.js';
import type { PulseSource } from '../types.js';

const pulse: PulseSource = {
  type: 'pulse', v1: 0, v2: 1, delay: 0,
  rise: 2e-301, width: 4e-301, fall: 2e-301, period: 1e-300,
};

describe('finite PULSE period reduction', () => {
  it('preserves the finite phase when the cycle quotient overflows', () => {
    expect(evaluatePulse(pulse, 1e20)).toBeCloseTo(0.500012833518872, 12);
  });
});
