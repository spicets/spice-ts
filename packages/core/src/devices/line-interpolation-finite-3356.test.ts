import { describe, expect, it } from 'vitest';
import type { StampContext } from './device.js';
import { TransmissionLine } from './transmission-line.js';

describe('lossless line finite history interpolation (#3356)', () => {
  it.each([1, 1e160])('interpolates both launched waves at time scale %s', scale => {
    for (const wave of [(x: number) => 2, (x: number) => 1 + x, (x: number) => 1 + x + x * x]) {
      const line = new TransmissionLine('T1', [0, -1, 1, -1], 0, 1, 50, 3 * scale);
      const rhs = new Map<number, number>();
      let x = 0;
      const ctx: StampContext = {
        time: 0, dt: scale, numNodes: 2, sourceScale: 1, useDcSourceValue: false,
        stampG: () => {}, stampC: () => {},
        stampB: (row, value) => { rhs.set(row, value); },
        getVoltage: node => node === 0 ? wave(x) : -wave(x),
        getCurrent: () => 0,
      };
      for (x = 0; x <= 2; x++) {
        ctx.time = x * scale;
        line.acceptTransientStep(ctx);
      }
      ctx.time = 4.5 * scale;
      line.stamp(ctx);
      expect(rhs.get(2)).toBeCloseTo(-wave(1.5), 12);
      expect(rhs.get(3)).toBeCloseTo(wave(1.5), 12);
    }
  });
});
