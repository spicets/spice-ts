import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { BSIM4 } from './bsim4/device.js';
import { setupBsim4Model, setupBsim4Instance } from './bsim4/setup.js';
import { preprocessBsim4 } from './bsim4/temp.js';
import { UnsupportedModelParameterError } from '../errors.js';
import { setupBsim4Junction, evaluateBsim4Junction } from './bsim4-junction.js';

// Native reference: ngspice-47 a80f6e3e95d51534905b1f23410a951802666656,
// src/spicelib/devices/bsim4/{b4set,b4temp,b4ld}.c, ECL-2.0.
describe('BSIM4 ordinary sidewall trap-assisted junction', () => {
  it('adds sidewall leakage and its Newton derivative to the source junction', () => {
    const geometry = { area: 0, perimeter: 3e-6, gateEdge: 0 };
    const base = setupBsim4Junction({ terminal: 'source', geometry });
    const tat = setupBsim4Junction({ terminal: 'source', geometry, parameters: { jtssws: 1e-4 } });
    const v = -0.5;
    expect(evaluateBsim4Junction(tat, v, 0).current).toBeLessThan(evaluateBsim4Junction(base, v, 0).current);
    expect(evaluateBsim4Junction(tat, v, 0).conductance).toBeGreaterThan(evaluateBsim4Junction(base, v, 0).conductance);
  });
  it('inherits all source sidewall parameters for the drain', () => {
    const geometry = { area: 0, perimeter: 3e-6, gateEdge: 0 };
    const parameters = { jtssws: 1e-4, njtssw: 12, xtssws: 0.12, tnjtssw: 0.3, vtssws: 6 };
    const source = setupBsim4Junction({ terminal: 'source', geometry, parameters, temperatureC: 85 });
    const drain = setupBsim4Junction({ terminal: 'drain', geometry, parameters, temperatureC: 85 });
    expect(drain).toEqual(source);
    const model = setupBsim4Model(parameters);
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 2e-6, as: 1e-12, ad: 1e-12, ps: 8e-6, pd: 8e-6 }, { d: 1, g: 2, s: 0, b: 3 });
    const processed = preprocessBsim4(model, instance, 358.15);
    expect(processed.drainJunction).toEqual(processed.sourceJunction);
  });
  it.each(['jtsswgs', 'jtsswgd'])('keeps %s unsupported', parameter => {
    const model = setupBsim4Model({ [parameter]: 1e-4 });
    const instance = setupBsim4Instance(model, { l: 1e-6, w: 2e-6 }, { d: 1, g: 2, s: 0, b: 3 });
    expect(() => preprocessBsim4(model, instance)).toThrow(UnsupportedModelParameterError);
  });
  it('adds bottom and sidewall currents and conductances independently', () => {
    const evaluate = (jtss: number, jtssws: number) => {
      const model = setupBsim4Model({ jtss, jtssws });
      const instance = setupBsim4Instance(model, { l: 1e-6, w: 2e-6, as: 2e-12, ps: 8e-6 }, { d: 1, g: 2, s: 0, b: 3 });
      return evaluateBsim4Junction(preprocessBsim4(model, instance).sourceJunction, -0.5, 0);
    };
    const base = evaluate(0, 0), bottom = evaluate(1, 0), side = evaluate(0, 1e-4), both = evaluate(1, 1e-4);
    for (const key of ['current', 'conductance'] as const) {
      const expected = bottom[key] + side[key] - base[key];
      expect(Math.abs(both[key] - expected)).toBeLessThan(Math.max(1e-25, Math.abs(expected) * 1e-12));
    }
    expect(both.current).toBeLessThan(bottom.current);
    expect(both.current).toBeLessThan(side.current);
  });
  it('leaves zero density and zero effective perimeter unchanged', () => {
    const geometry = { area: 2e-12, perimeter: 0, gateEdge: 1e-6 };
    const base = setupBsim4Junction({ terminal: 'source', geometry });
    for (const parameters of [{ jtssws: 0 }, { jtssws: 1e-4 }]) {
      const actual = setupBsim4Junction({ terminal: 'source', geometry, parameters });
      expect(evaluateBsim4Junction(actual, -0.5, 1e-12)).toEqual(evaluateBsim4Junction(base, -0.5, 1e-12));
    }
  });
  it.each<Record<string, number>>([{ vtssws: 0 }, { vtssws: -1 }, { njtssw: 0 }, { njtssw: 1, tnjtssw: -10 }])('rejects invalid sidewall threshold or emission domain %j', parameters => {
    expect(() => setupBsim4Junction({ terminal: 'source', geometry: { area: 0, perimeter: 1e-6, gateEdge: 0 },
      parameters: { jtssws: 1e-4, ...parameters }, temperatureC: 85 })).toThrow();
  });
  it.each([-1, -0.5, -0.01, 0, 0.1])('matches finite-difference conductance at %s V', voltage => {
    const model = setupBsim4Junction({ terminal: 'source', geometry: { area: 0, perimeter: 3e-6, gateEdge: 0 },
      parameters: { jtssws: 1e-4, njtssw: 12, vtssws: 6 }, temperatureC: 85 });
    const step = 1e-6;
    const numeric = (evaluateBsim4Junction(model, voltage + step, 0).current - evaluateBsim4Junction(model, voltage - step, 0).current) / (2 * step);
    const analytic = evaluateBsim4Junction(model, voltage, 0).conductance;
    expect(Math.abs(numeric - analytic)).toBeLessThan(Math.max(1e-14, Math.abs(analytic) * 1e-5));
  });
});

interface Reference { polarity: 'n' | 'p'; temp: number; deck: string; sha256: string; rows: number[][]; ops: { deck: string; sha256: string; row: number[] }[] }
const reference = JSON.parse(readFileSync(new URL('./__fixtures__/bsim4/sidewall-tat/reference.json', import.meta.url), 'utf8')) as { cases: Reference[] };
function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-14, Math.abs(expected) * 1e-5));
}

describe('BSIM4 sidewall threshold model validation', () => {
  const deck = (parameters: string) => `Sidewall threshold validation
.model mod nmos level=14 version=4.8.2 ${parameters}
M1 d g 0 0 mod l=1u w=2u
Vd d 0 1
Vg g 0 1
.op
.end`;

  it.each(['jtssws=0 vtssws=-1', 'jtssws=0 jtsswd=0 vtsswd=-1',
    'jtssws=0 jtsswd=0 vtssws=-1 vtsswd=2'])('rejects negative threshold with zero density: %s', async parameters => {
    await expect(simulate(deck(parameters))).rejects.toThrow(/VTSSW/i);
  });

  it('accepts zero thresholds when both densities are zero', async () => {
    const result = await simulate(deck('jtssws=0 jtsswd=0 vtssws=0 vtsswd=0'));
    expect(result.dc).toBeDefined();
  });
});

describe('ngspice-47 ordinary sidewall TAT decks', () => {
  for (const row of reference.cases) {
    it(`matches ${row.polarity}mos at ${row.temp} C in DC and OP`, async () => {
      expect(createHash('sha256').update(row.deck).digest('hex')).toBe(row.sha256);
      const sweep = (await simulate(row.deck)).dcSweep!;
      const device = parse(row.deck).compile().devices.find(d => d.name === 'M1') as BSIM4;
      device.setTemperature(row.temp);
      const sign = row.polarity === 'n' ? 1 : -1;
      expect(sweep.sweepValues.length).toBe(row.rows.length);
      for (const [index, native] of row.rows.entries()) {
        const [bias, , vb, vd, vs, ibs, ibd, gbs, gbd] = native as [number, number, number, number, number, number, number, number, number];
        close(sweep.sweepValues[index]!, bias);
        close(sweep.current('Vb')[index]!, vb);
        close(sweep.current('Vd')[index]!, vd);
        close(sweep.current('Vs')[index]!, vs);
        const op = device.evaluate({ vgs: 0, vds: 0, vbs: sign * bias }, 1e-12);
        close(op.cbs, ibs); close(op.cbd, ibd); close(op.gbs, gbs); close(op.gbd, gbd);
        const nativeOp = row.ops[index]!;
        expect(createHash('sha256').update(nativeOp.deck).digest('hex')).toBe(nativeOp.sha256);
        const result = await simulate(nativeOp.deck);
        close(result.dc!.current('Vb'), nativeOp.row[2]!);
        close(result.dc!.current('Vd'), nativeOp.row[3]!);
        close(result.dc!.current('Vs'), nativeOp.row[4]!);
      }
    });
  }
});
