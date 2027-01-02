import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { realVector } from '../parser/control/vector.js';
import { getMeasure2, type MeasurePlot } from './measure2.js';

// Self-authored vectors and decks, MIT license. Extreme values use analytic references.
function plotOf(times: number[], values: number[]): MeasurePlot {
  const axis = realVector('time', times);
  const out = realVector('v(out)', values, axis);
  return { type: 'tran', scale: axis, vector: key => key === 'time' ? axis : key === 'v(out)' ? out : undefined };
}

function rms(times: number[], values: number[], from = 0, to = 1): number {
  const result = getMeasure2(['tran', 'r', 'rms', 'v(out)', `from=${from}`, `to=${to}`], plotOf(times, values));
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function expectRelative(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(actual).not.toBe(0);
  expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-12);
}

describe('finite RMS', () => {
  it.each([1, -1, 1e200, -1e200, 1e-200, -1e-200])('measures constant %s on a Simpson window', amplitude => {
    expectRelative(rms([0, 0.5, 1], [amplitude, amplitude, amplitude]), Math.abs(amplitude));
  });

  it.each([2, 1e200, 1e-200])('measures a deck at amplitude %s', async amplitude => {
    const deck = ['Self-authored RMS regression', `v1 out 0 ${amplitude}`, 'r1 out 0 1k', '.tran 100u 2m', '.measure tran card rms v(out)', '.end'].join('\n');
    const result = await simulate(deck);
    expect(result.measurements?.[0]?.status).toBe('ok');
    expectRelative(result.measurements![0].value!, amplitude);
  });

  it('uses interpolated endpoints and existing quadrature on a linear waveform', () => {
    expectRelative(rms([0, 1, 2, 3, 4], [0, 1, 2, 3, 4], 0.5, 3.5), Math.sqrt(5));
  });

  it.each([1, 1e200, 1e-200])('preserves Simpson 3/8 for a scaled linear waveform %s', scale => {
    expectRelative(rms([0, 1 / 3, 2 / 3, 1], [0, scale, 2 * scale, 3 * scale]), Math.sqrt(3) * scale);
  });

  it.each([1e200, 1e-200])('preserves interpolated window quadrature at scale %s', scale => {
    expectRelative(rms([0, 1, 2, 3, 4], [0, scale, 2 * scale, 3 * scale, 4 * scale], 0.5, 3.5), Math.sqrt(5) * scale);
  });

  it('uses the trapezoid path on unequal widths', () => {
    expectRelative(rms([0, 0.25, 1], [0, 1, 2]), Math.sqrt(2));
  });

  it('does not turn infinite inputs into finite measurements', () => {
    expect(Number.isFinite(rms([0, 0.5, 1], [Infinity, Infinity, Infinity]))).toBe(false);
  });
});
