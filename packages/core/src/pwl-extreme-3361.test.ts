import { describe, expect, it } from 'vitest';
import { evaluatePwl } from './devices/voltage-source.js';

describe('PWL extreme interpolation', () => {
  it('interpolates finite opposite-sign endpoints without overflow', () => {
    const waveform = { type: 'pwl' as const, points: [
      { time: 0, value: -1e308 }, { time: 1, value: 1e308 },
    ] };
    expect(evaluatePwl(waveform, 0.5)).toBe(0);
  });
});
