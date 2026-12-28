import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { BJT } from './bjt.js';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

// Self-authored MIT decks. Each stored deck was passed unchanged to both simulators,
// with an ngspice control block added only to run AC and wrdata terminal currents.
// Native laws: ngspice-47 bjttemp.c lines 56-57, 81, 130-131.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
const deck = `BJT transit temperature
.options temp=85
vc c 0 1 ac 1
vb b 0 0.7
ve e 0 0
q1 c b e qm
.model qm NPN(IS=1e-15 BF=100 TF=1n TR=2n TTF1=0.002 TTF2=0.00001 TTR1=-0.001 TTR2=0.00001)
.ac dec 1 1k 1Meg
.end`;
const oracle = JSON.parse(readFileSync(new URL('./bjt-transit-temp.oracle.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; rows: number[][];
}[];
const errors: { absolute: number; relative: number }[] = [];

describe('BJT transit temperature coefficients', () => {
  it('accepts a public AC deck away from TNOM', async () => {
    const result = await simulate(deck);
    expect(result.ac!.frequencies.length).toBe(4);
  });

  it('restores nominal transit times after repeated temperature changes', () => {
    const device = new BJT('Q1', [0, 1, 2], { TF: 1e-9, TR: 2e-9, TTF1: 0.002, TTF2: 0.00001, TTR1: -0.001, TTR2: 0.00001 });
    for (const temperature of [85, -15, 85, 27]) {
      device.setTemperature(temperature);
      const dt = temperature - 27;
      expect(device.params.TF).toBeCloseTo(1e-9 * (1 + 0.002 * dt + 0.00001 * dt * dt), 20);
      expect(device.params.TR).toBeCloseTo(2e-9 * (1 - 0.001 * dt + 0.00001 * dt * dt), 20);
    }
  });

  it.each(oracle)('matches ngspice-47 complex terminal currents: $name', async ({ deck: input, rows }) => {
    const ac = (await simulate(input)).ac!;
    expect(ac.frequencies).toHaveLength(rows.length);
    for (const [index, row] of rows.entries()) {
      expect(ac.frequencies[index]).toBeCloseTo(row[0], 5);
      for (const [sourceIndex, source] of ['vc', 'vb', 've'].entries()) {
        const point = ac.current(source)[index];
        const angle = point.phase * Math.PI / 180;
        const actual = [point.magnitude * Math.cos(angle), point.magnitude * Math.sin(angle)];
        for (const [part, value] of actual.entries()) {
          const reference = row[1 + sourceIndex * 2 + part];
          const absolute = Math.abs(value - reference);
          errors.push({ absolute, relative: absolute / Math.max(Math.abs(reference), 1e-30) });
          expect(absolute, `${source} component ${part} at ${row[0]} Hz`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference));
        }
      }
    }
  });

  afterAll(() => {
    if (!errors.length) return;
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    const absolute = errors.map(e => e.absolute);
    const relative = errors.map(e => e.relative);
    console.info('Transit temperature parity', { count: errors.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative) });
  });

  it('rejects invalid effective transit times without mutating state', () => {
    for (const [field, coefficient] of [['TTF1', -1], ['TTR1', -1], ['TTF2', -1], ['TTR2', 1e308]] as const) {
      const device = new BJT('Q1', [0, 1, 2], { TF: 1e-9, TR: 2e-9, [field]: coefficient });
      const before = { ...device.params };
      expect(() => device.setTemperature(85)).toThrow(InvalidCircuitError);
      expect(device.getTemperature()).toBe(27);
      expect(device.params).toEqual(before);
    }
  });

  it('keeps zero transit times zero even with large coefficients', () => {
    const device = new BJT('Q1', [0, 1, 2], { TTF2: 1e308, TTR2: 1e308 });
    device.setTemperature(85);
    expect(device.params.TF).toBe(0);
    expect(device.params.TR).toBe(0);
  });

  it('isolates instances sharing model input', () => {
    const model = { TF: 1e-9, TR: 2e-9, TTF1: 0.002, TTR2: 0.00001 };
    const a = new BJT('Q1', [0, 1, 2], model);
    const b = new BJT('Q2', [0, 1, 2], model);
    a.setTemperature(85);
    expect(b.params.TF).toBe(1e-9);
    expect(b.params.TR).toBe(2e-9);
    expect(model.TF).toBe(1e-9);
  });

  it('applies transit and TLEVC=1 junction laws together', () => {
    const device = new BJT('Q1', [0, 1, 2], {
      TF: 1e-9, TTF1: 0.002, TLEVC: 1, CJE: 1e-12, CTE: 0.001, VJE: 0.75, TVJE: 0.0001,
    });
    device.setTemperature(85);
    expect(device.params.TF).toBeCloseTo(1e-9 * (1 + 0.002 * 58), 20);
    expect(device.params.CJE).toBeCloseTo(1e-12 * (1 + 0.001 * 58), 23);
    expect(device.params.VJE).toBeCloseTo(0.75 - 0.0001 * 58, 12);
  });
});
