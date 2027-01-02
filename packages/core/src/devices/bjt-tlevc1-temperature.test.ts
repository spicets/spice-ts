import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { BJT } from './bjt.js';
import { readFileSync } from 'node:fs';

// ngspice-47 a80f6e3e95d51534905b1f23410a951802666656, bjttemp.c:260-313.
// Source: https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjttemp.c
// Licence: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING (modified BSD).
// Regenerate original MIT deck bytes and oracle with spice-heavy python3 packages/core/src/devices/bjt-tlevc1-oracle-gen.py.
const oracle = JSON.parse(readFileSync(new URL('./bjt-tlevc1-oracle.json', import.meta.url), 'utf8')) as {
  deck: string; frequencies: number[]; currents: Record<string, number[][]>;
}[];

// Self-authored MIT test deck. Same bytes may be run with ngspice-47.
const deck = `TLEVC AC
.options temp=85
vc c 0 0
vb b 0 0 ac 1
ve e 0 0
vs s 0 0
q1 c b e s qm
.model qm NPN (TLEVC=1 CJE=1n CTE=0.002 VJE=0.8 TVJE=0.001)
.ac dec 1 1k 1Meg
.end
`;

describe('BJT TLEVC=1', () => {
  it('runs a public AC deck with temperature-dependent junction charge', async () => {
    const result = await simulate(deck);
    expect(result.ac!.current('vb')).toHaveLength(4);
  });

  it('recomputes effective junction parameters from nominal', () => {
    const model = { TLEVC: 1, CJE: 1e-9, CJC: 2e-9, CJS: 3e-9, VJE: 0.8, VJC: 0.7, VJS: 0.9,
      CTE: 0.002, CTC: 0.003, CTS: 0.004, TVJE: 0.001, TVJC: 0.002, TVJS: 0.003 };
    const bjt = new BJT('Q1', [0, 1, -1], model);
    const other = new BJT('Q2', [0, 1, -1], model);
    for (const temperature of [85, -15, 85, 27]) {
      bjt.setTemperature(temperature);
      const dt = temperature - 27;
      expect(bjt.params.CJE).toBeCloseTo(1e-9 * (1 + 0.002 * dt), 20);
      expect(bjt.params.CJC).toBeCloseTo(2e-9 * (1 + 0.003 * dt), 20);
      expect(bjt.params.CJS).toBeCloseTo(3e-9 * (1 + 0.004 * dt), 20);
      expect(bjt.params.VJE).toBeCloseTo(0.8 - 0.001 * dt, 14);
      expect(bjt.params.VJC).toBeCloseTo(0.7 - 0.002 * dt, 14);
      expect(bjt.params.VJS).toBeCloseTo(0.9 - 0.003 * dt, 14);
    }
    expect(other.params.CJE).toBe(1e-9);
  });

  it('matches ngspice-47 AC terminal currents on identical deck bytes', async () => {
    const absolute: number[] = [];
    const relative: number[] = [];
    const losses: string[] = [];
    for (const fixture of oracle) {
      try {
        const result = await simulate(fixture.deck);
        expect(Array.from(result.ac!.frequencies)).toEqual(fixture.frequencies);
        for (const [source, expected] of Object.entries(fixture.currents)) {
          const actual = result.ac!.current(source);
          expect(actual).toHaveLength(expected.length);
          expected.forEach((reference, index) => {
            const point = actual[index];
            const radians = point.phase * Math.PI / 180;
            const rectangular = [point.magnitude * Math.cos(radians), point.magnitude * Math.sin(radians)];
            reference.forEach((value, component) => {
              const error = Math.abs(rectangular[component] - value);
              const rel = error / Math.max(Math.abs(value), 1e-30);
              absolute.push(error);
              relative.push(rel);
              if (!Number.isFinite(error) || error > 1e-12 + 2e-5 * Math.abs(value)) {
                losses.push(`${fixture.deck.split('\n')[0]} ${source} ${index} ${component} actual=${rectangular[component]} expected=${value} abs=${error} rel=${rel}`);
              }
            });
          });
        }
      } catch (error) { losses.push(`${fixture.deck.split('\n')[0]}: ${String(error)}`); }
    }
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    console.info('BJT TLEVC=1 ngspice comparison', { points: absolute.length, maxAbsolute: Math.max(...absolute), rmsAbsolute: rms(absolute), maxRelative: Math.max(...relative), rmsRelative: rms(relative), losses });
    expect(absolute).toHaveLength(3072);
    expect(losses).toEqual([]);
  });

  it.each(['CTE', 'CTC', 'CTS', 'TVJE', 'TVJC', 'TVJS'])('rejects invalid effective %s without changing state', coefficient => {
    const model = { TLEVC: 1, CJE: 1e-9, CJC: 1e-9, CJS: 1e-9, [coefficient]: coefficient.startsWith('CT') ? -1 : 1 };
    const bjt = new BJT('Q1', [0, 1, -1], model);
    const before = { ...bjt.params };
    expect(() => bjt.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
    expect(bjt.getTemperature()).toBe(27);
    expect(bjt.params).toEqual(before);
  });

  it.each(['CTE', 'CTC', 'CTS', 'TVJE', 'TVJC', 'TVJS'])('rejects non-finite effective %s', coefficient => {
    const bjt = new BJT('Q1', [0, 1, -1], {
      TLEVC: 1, CJE: 1e-9, CJC: 1e-9, CJS: 1e-9, [coefficient]: Number.MAX_VALUE,
    });
    expect(() => bjt.setTemperature(85)).toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT' }));
  });

  it('retains the charge path when a nominally nonzero capacitance reaches zero', () => {
    const bjt = new BJT('Q1', [0, 1, -1], { TLEVC: 1, CJE: 1e-9, CTE: -0.02 }, undefined, undefined, 77);
    expect(bjt.params.CJE).toBe(0);
    expect(bjt.integratesTransientCharge).toBe(true);
    bjt.setTemperature(27);
    expect(bjt.params.CJE).toBe(1e-9);
  });

  it('keeps the default TLEVC=0 law and rejects other selectors away from TNOM', () => {
    const control = new BJT('Q1', [0, 1, -1], { CJE: 1e-9 });
    const inert = new BJT('Q2', [0, 1, -1], { CJE: 1e-9, TLEVC: 0, CTE: 0.1, TVJE: 0.1 });
    control.setTemperature(85);
    inert.setTemperature(85);
    expect(inert.params).toEqual(control.params);
    const unsupported = new BJT('Q3', [0, 1, -1], { TLEVC: 2 });
    expect(() => unsupported.setTemperature(85)).toThrow(/TLEVC/);
  });
});
