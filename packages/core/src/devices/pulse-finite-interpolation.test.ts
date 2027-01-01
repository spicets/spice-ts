import { describe, expect, it } from 'vitest';
import { evaluatePulse } from './voltage-source.js';
import type { PulseSource } from '../types.js';
import { simulate } from '../index.js';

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

  it('interpolates both edges and exact corners through repeated delayed cycles', () => {
    const pulse = { ...extreme, delay: 4 };
    for (const cycle of [0, 4]) {
      for (const [offset, expected] of [[0, -1], [0.25, -0.5], [0.5, 0], [0.75, 0.5],
        [1, 1], [2, 1], [2.25, 0.5], [2.5, 0], [2.75, -0.5], [3, -1]]) {
        expect(evaluatePulse(pulse, 4 + cycle + offset) / 1e308).toBeCloseTo(expected, 14);
      }
    }
  });

  it('preserves exact endpoints and reversed slopes', () => {
    const pulse = { ...extreme, v1: 1e308, v2: -1e308 };
    expect(evaluatePulse(pulse, 0)).toBe(pulse.v1);
    expect(evaluatePulse(pulse, 1)).toBe(pulse.v2);
    expect(evaluatePulse(pulse, 2)).toBe(pulse.v2);
    expect(evaluatePulse(pulse, 3)).toBe(pulse.v1);
    expect(evaluatePulse(pulse, 0.25) / 1e308).toBeCloseTo(0.5, 14);
    expect(evaluatePulse(pulse, 2.25) / 1e308).toBeCloseTo(-0.5, 14);
  });

  it('stays bounded for same-sign extremes and tiny edge times', () => {
    const same = { ...extreme, v1: 1e308, v2: 1.5e308 };
    expect(evaluatePulse(same, 0.5) / 1e308).toBeCloseTo(1.25, 14);
    expect(evaluatePulse(same, 2.5) / 1e308).toBeCloseTo(1.25, 14);
    const tiny = { ...extreme, v1: 0, v2: 1e-100, rise: 1e-250, width: 1e-250, fall: 1e-250, period: 4e-250 };
    expect(evaluatePulse(tiny, 0.5e-250) / 1e-100).toBeCloseTo(0.5, 14);
    expect(evaluatePulse(tiny, 2.5e-250) / 1e-100).toBeCloseTo(0.5, 14);
  });

  it('retains the original arithmetic for ordinary edges', () => {
    const pulse = { ...extreme, v1: -0.3, v2: 1.7, rise: 0.7, width: 0.5, fall: 0.8 };
    for (const t of [0.1, 0.2, 0.4]) {
      expect(evaluatePulse(pulse, t)).toBe(pulse.v1 + (pulse.v2 - pulse.v1) * t / pulse.rise);
    }
    for (const t of [1.3, 1.5, 1.8]) {
      expect(evaluatePulse(pulse, t)).toBe(pulse.v2 + (pulse.v1 - pulse.v2) * (t - pulse.rise - pulse.width) / pulse.fall);
    }
  });

  it('uses the transient step as the default edge duration', () => {
    const pulse = { ...extreme, rise: 0, fall: 0 };
    expect(evaluatePulse(pulse, 0.5, 1)).toBe(0);
    expect(evaluatePulse(pulse, 2.5, 1)).toBe(0);
  });

  it.each(['V', 'I'])('solves a public transient with an extreme %s source', async (kind) => {
    const netlist = `pulse transient\n${kind}1 ${kind === 'V' ? '1 0' : '0 1'} PULSE(-1e308 1e308 0 1 1 1 4)\nR1 1 0 1\n.tran 0.1 3\n.end`;
    const result = await simulate(netlist);
    const transient = result.transient!;
    const values = transient.voltage('1');
    expect(values.length).toBeGreaterThan(2);
    expect(values.every(Number.isFinite)).toBe(true);
    expect(transient.time.some((time) => time > 0 && time < 1)).toBe(true);
    expect(transient.time.some((time) => time > 2 && time < 3)).toBe(true);
    for (let i = 0; i < values.length; i++) {
      expect(values[i] / 1e308).toBeCloseTo(evaluatePulse(extreme, transient.time[i]) / 1e308, 11);
    }
  });
});
