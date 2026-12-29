import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { resolveHFET1Instance, resolveHFET1Model } from './hfet1-model.js';
import { HFET1 } from './hfet1.js';

// Self-authored MIT-licensed circuit, also suitable for ngspice -b.
const deck = (temperature: number, length = 1, width = 10, bias = 0.1) => `HFET1 KMU #3176
VD d 0 ${bias}
VG g 0 ${bias}
Z1 d g 0 h L=${length}u W=${width}u
.model h nhfet level=5 mu=0.4 kmu=0.001 js1s=0 js1d=0
.temp ${temperature}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.control
set numdgt=15
run
print i(vd)
.endc
.end
`;

describe('HFET1 KMU (#3176)', () => {
  it('accepts a nonzero mobility coefficient on a public operating point', async () => {
    const result = await simulate(deck(85));
    expect(Number.isFinite(result.dc!.current('VD'))).toBe(true);
  });

  it('derives effective mobility from nominal temperature without compounding', () => {
    const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, MU: 0.4, KMU: 0.001 } });
    const instance = resolveHFET1Instance();
    const device = new HFET1('Z1', [0, 1, -1], model, instance);
    device.setTemperature(85);
    expect(instance.effectiveMobility).toBeCloseTo(0.342, 12);
    device.setTemperature(-15);
    expect(instance.effectiveMobility).toBeCloseTo(0.442, 12);
    device.setTemperature(27);
    expect(instance.effectiveMobility).toBeCloseTo(0.4, 12);
    expect(model.VS).toBe(1.5e5);
  });

  // ngspice-47, pinned a80f6e3. Gate and drain are equipotential, so the
  // measured drain terminal has no gate-drain leakage contribution.
  it.each([
    [-15, 1, 10, 0.1, -1.20377278582629e-6],
    [-15, 1, 10, -0.1, 8.506064860709972e-10],
    [-15, 2, 30, 0.1, -1.82308677593838e-6],
    [-15, 2, 30, -0.1, 1.282920347280577e-9],
    [27, 1, 10, 0.1, -1.8171682790525e-6],
    [27, 1, 10, -0.1, 3.534439929443318e-9],
    [27, 2, 30, 0.1, -2.75471369085643e-6],
    [27, 2, 30, -0.1, 5.335191844157135e-9],
    [85, 1, 10, 0.1, -2.69381771474419e-6],
    [85, 1, 10, -0.1, 1.453063028085872e-8],
    [85, 2, 30, 0.1, -4.08377424030277e-6],
    [85, 2, 30, -0.1, 2.194416971183689e-8],
  ])('matches ngspice at %i C L=%i W=%i Vds=%f', async (temp, l, w, bias, expected) => {
    const actual = (await simulate(deck(temp, l, w, bias))).dc!.current('VD');
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(expected));
  });

  it('isolates shared model instances and rejects nonphysical effective mobility', () => {
    const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: { LEVEL: 5, KMU: 0.001 } });
    const first = resolveHFET1Instance();
    const second = resolveHFET1Instance({ TEMP: 85 });
    const a = new HFET1('A', [0, 1, -1], model, first, -15);
    new HFET1('B', [0, 1, -1], model, second);
    expect(first.effectiveMobility).toBeCloseTo(0.442, 12);
    expect(second.effectiveMobility).toBeCloseTo(0.342, 12);
    a.setTemperature(27);
    a.setTemperature(85);
    a.setTemperature(-15);
    expect(first.effectiveMobility).toBeCloseTo(0.442, 12);
    expect(second.effectiveMobility).toBeCloseTo(0.342, 12);
    expect(() => a.setTemperature(1000)).toThrow(/effective mobility/);
    expect(first.effectiveMobility).toBeCloseTo(0.442, 12);
  });

  it('preserves default and explicit zero KMU', async () => {
    const explicit = deck(85).replace('kmu=0.001', 'kmu=0');
    const implicit = explicit.replace('kmu=0 ', '');
    expect((await simulate(explicit)).dc!.current('VD')).toBe((await simulate(implicit)).dc!.current('VD'));
  });

  it('restores circuit TNOM state after an unsupported nonnominal value', () => {
    const circuit = parse(deck(85));
    const restore = circuit.snapshotControlState();
    circuit.setNominalTemperature(40);
    expect(() => circuit.compile()).toThrow(/TNOM=40/);
    restore();
    expect(circuit.nominalTemperature).toBeUndefined();
    expect(() => circuit.compile()).not.toThrow();
  });

  it('runs a DC sweep with nonzero KMU', async () => {
    const input = `HFET1 KMU DC #3176
VD d 0 0
Z1 d d 0 h L=1u W=10u
.model h nhfet level=5 mu=0.4 kmu=0.001 js1s=0 js1d=0
.temp 85
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.dc VD -0.1 0.1 0.05
.control
set numdgt=15
run
print i(vd)
.endc
.end
`;
    const expected = [1.455339785721234e-8, 4.232628711257832e-8, 0, -5.57824744662289e-7, -2.69383528358832e-6];
    const actual = (await simulate(input)).dcSweep!.current('VD');
    expect(actual.length).toBe(expected.length);
    expected.forEach((value, i) => {
      expect(Math.abs(actual[i] - value)).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(value));
    });
  });
});
