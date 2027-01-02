import { describe, expect, it } from 'vitest';
import type { StampContext } from './device.js';
import { VoltageSource } from './voltage-source.js';
import type { SourceWaveform } from '../types.js';

function rhs(source: VoltageSource): number[] {
  const values: number[] = [];
  const ctx: StampContext = {
    stampG: () => {}, stampB: (_row, value) => values.push(value), stampC: () => {},
    getVoltage: () => 0, getCurrent: () => 0, time: 0, dt: 0,
    numNodes: 1, sourceScale: 1, useDcSourceValue: true,
  };
  source.stamp(ctx);
  return values;
}

describe('voltage source finite DC values', () => {
  for (const type of ['dc', 'ac'] as const) {
    for (const invalid of [NaN, Infinity, -Infinity]) {
      it(`${type} rejects ${invalid} updates without changing the source or stamp`, () => {
        const waveform: SourceWaveform = type === 'dc'
          ? { type: 'dc', value: -2 }
          : { type: 'ac', dc: -2, magnitude: 1, phase: 0 };
        const original = structuredClone(waveform);
        const source = new VoltageSource('V1', [0, -1], 0, waveform);
        expect(() => source.setParameter(invalid)).toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
        expect(source.getParameter()).toBe(-2);
        expect(waveform).toEqual(original);
        expect(source.waveform).toBe(waveform);
        expect(rhs(source)).toEqual([-2]);
      });

      it(`${type} rejects ${invalid} at construction`, () => {
        const waveform: SourceWaveform = type === 'dc'
          ? { type: 'dc', value: invalid }
          : { type: 'ac', dc: invalid, magnitude: 1, phase: 0 };
        expect(() => new VoltageSource('V1', [0, -1], 0, waveform))
          .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
      });
    }

    it(`${type} accepts signed and zero finite DC values`, () => {
      const waveform: SourceWaveform = type === 'dc'
        ? { type: 'dc', value: 0 }
        : { type: 'ac', magnitude: 1, phase: 0 };
      const source = new VoltageSource('V1', [0, -1], 0, waveform);
      expect(source.getParameter()).toBe(0);
      for (const value of [-3, 0, 4]) {
        source.setParameter(value);
        expect(source.getParameter()).toBe(value);
        expect(rhs(source)).toEqual([value]);
      }
    });
  }
});
