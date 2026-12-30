import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { solveStep } from '../analysis/step.js';
import { solveDCSweep } from '../analysis/dc-sweep.js';
import { resolveOptions } from '../types.js';
import { Diode } from './diode.js';

it('matches ngspice-47 TLEV=2 at nominal temperature', async () => {
  const result = await simulate(`TLEV 2 temperature probe
V1 a 0 0.6
D1 a 0 dm
.model dm D(level=1 tlev=2 is=1e-14 n=1)
.op
.end`);
  expect(Math.abs(result.dc!.current('V1') - -1.18719629558707e-4)).toBeLessThan(1.18719629558707e-6);
});

it('matches native multi-instance temperature sweep', async () => {
  const result = await simulate(`TLEV2 default and custom multi-instance sweep
V2 a 0 0.6
V0 b 0 0.6
Vx c 0 0.6
Vside d 0 0.6
D2 a 0 d2
D0 b 0 d0
Dx c 0 dx
Ds d 0 ds area=2 pj=3 m=4
.model d2 D(level=1 tlev=2 is=1e-14 n=1)
.model d0 D(level=1 tlev=0 is=1e-14 n=1)
.model dx D(level=1 tlev=2 is=1e-14 n=1 eg=1.3 gap1=0.001 gap2=700)
.model ds D(level=1 tlev=2 is=1e-14 n=1 jsw=2e-14 ns=1.3 eg=1.3 gap1=0.001 gap2=700)
.dc temp -20 100 60
.end`);
  const references = {
    V2: [-1.02511161336115e-6, -3.51218915619372e-4, -2.16204349712481e-2],
    V0: [-1.83132390938470e-6, -3.05675352780347e-4, -1.07999093631139e-2],
    Vx: [-3.13708565704960e-7, -4.60214122256058e-4, -7.89732079831687e-2],
    Vside: [-2.64987121499552e-6, -3.71995035174386e-3, -6.33787134774019e-1],
  };
  for (const [source, expected] of Object.entries(references)) {
    const actual = result.dcSweep!.current(source);
    expected.forEach((value, i) => expect(Math.abs(actual[i] - value)).toBeLessThan(Math.abs(value) * 0.01));
  }
});

it('matches native TCV and zero-TCV breakdown temperature sweeps', async () => {
  const result = await simulate(`TLEV2 breakdown temperature sweep
Vt a 0 -5
Vz b 0 -5
Dt a 0 dt
Dz b 0 dz
.model dt D(level=1 tlev=2 is=1e-14 bv=5 ibv=1m tcv=0.001)
.model dz D(level=1 tlev=2 is=1e-14 bv=5 ibv=1m tcv=0)
.dc temp -20 100 60
.end`);
  const references = {
    Vt: [2.097291758851913e-8, 1.111983463133864e-2, 8.505428768280990e1],
    Vz: [1.000000004999793e-3, 9.999999925224892e-4, 9.999763475861019e-4],
  };
  for (const [source, expected] of Object.entries(references)) {
    const actual = result.dcSweep!.current(source);
    expected.forEach((value, i) => expect(Math.abs(actual[i] - value)).toBeLessThan(Math.abs(value) * 0.01));
  }
});

it('matches native nondefault bandgap depletion capacitance at 100 C', async () => {
  const result = await simulate(`TLEV2 junction capacitance at 100 C
V1 a 0 DC -1 AC 1
D1 a 0 dm area=2 pj=3 m=4
.model dm D(level=1 tlev=2 is=1e-14 n=1 cjo=10p vj=0.8 m=0.4 cjsw=4p vjsw=0.7 mjsw=0.3 eg=1.3 gap1=0.001 gap2=700)
.temp 100
.ac lin 1 1meg 1meg
.end`);
  const current = result.ac!.current('V1')[0]!;
  const imaginary = current.magnitude * Math.sin(current.phase * Math.PI / 180);
  expect(Math.abs(imaginary - -6.23549763160754e-4)).toBeLessThan(6.23549763160754e-6);
});

it('restores TLEV=2 parameters after repeated step and DC temperature sweeps', () => {
  const compiled = parse(`TLEV2 restoration
V1 in 0 1
R1 in out 100
D1 out 0 dm dtemp=10
.model dm D(level=1 tlev=2 is=1e-14 eg=1.3 gap1=0.001 gap2=700)
.step temp list -20 27 100
.op
.end`).compile();
  const diode = compiled.devices.find(device => device.name === 'D1') as Diode;
  const initial = { ...diode.params };
  const initialTemperature = diode.getTemperature();
  for (let i = 0; i < 2; i++) {
    solveStep(compiled, compiled.steps[0], undefined, []);
    expect(diode.getTemperature()).toBe(initialTemperature);
    expect(diode.params).toEqual(initial);
    const sweep = solveDCSweep(compiled, { type: 'dc', source: 'temp', start: -20, stop: 100, step: 60 }, resolveOptions());
    expect([...sweep.voltage('out')]).toHaveLength(3);
    expect(diode.getTemperature()).toBe(initialTemperature);
    expect(diode.params).toEqual(initial);
  }
});

it('distinguishes TLEV=2 from both native alternatives away from TNOM', async () => {
  for (const temp of [-20, 100]) {
    const currents = await Promise.all([0, 1, 2].map(async tlev => {
      const result = await simulate(`TLEV2 causal control
V1 a 0 0.6
D1 a 0 dm
.model dm D(level=1 tlev=${tlev} is=1e-14)
.temp ${temp}
.op
.end`);
      return result.dc!.current('V1');
    }));
    for (const other of [currents[0], currents[1]]) {
      expect(Math.abs(currents[2] - other) / Math.abs(currents[2])).toBeGreaterThan(0.01);
    }
  }
});

it('preserves independent instance temperatures and selectors', async () => {
  const instance = (source: string, node: string, model: string, selector: number, dtemp: number) => `
V${source} ${node} 0 0.6
D${source} ${node} 0 ${model} dtemp=${dtemp}
.model ${model} D(level=1 tlev=${selector} is=1e-14)`;
  const a = instance('1', 'a', 'd1', 2, 10);
  const b = instance('2', 'b', 'd2', 1, -10);
  const run = (body: string) => simulate(`Isolation\n${body}\n.temp 80\n.op\n.end`);
  const [combined, singleA, singleB] = await Promise.all([run(a + b), run(a), run(b)]);
  expect(combined.dc!.current('V1')).toBeCloseTo(singleA.dc!.current('V1'), 12);
  expect(combined.dc!.current('V2')).toBeCloseTo(singleB.dc!.current('V2'), 12);
});

it('changes depletion capacitance for TLEV=2 away from nominal temperature', async () => {
  const values = await Promise.all([0, 1, 2].map(async tlev => {
    const result = await simulate(`TLEV2 AC causal control
V1 a 0 DC -1 AC 1
D1 a 0 dm area=2 pj=3 m=4
.model dm D(level=1 tlev=${tlev} cjo=10p vj=0.8 m=0.4 cjsw=4p vjsw=0.7 mjsw=0.3 eg=1.3 gap1=0.001 gap2=700)
.temp 100
.ac lin 1 1meg 1meg
.end`);
    return result.ac!.current('V1')[0]!.magnitude;
  }));
  for (const other of [values[0], values[1]]) {
    expect(Math.abs(values[2] - other) / values[2]).toBeGreaterThan(0.01);
  }
});

it('changes transient charge response for TLEV=2 away from nominal temperature', async () => {
  const outputs = await Promise.all([0, 1, 2].map(async tlev => {
    const result = await simulate(`TLEV2 transient charge control
V1 in 0 PULSE(-1 0 1u 0.1u 0.1u 3u 8u)
R1 in out 100k
D1 out 0 dm area=2 pj=3 m=4
.model dm D(level=1 tlev=${tlev} cjo=10p vj=0.8 m=0.4 cjsw=4p vjsw=0.7 mjsw=0.3 eg=1.3 gap1=0.001 gap2=700)
.temp 100
.tran 0.1u 3u 0 0.02u
.end`);
    const time = result.transient!.time;
    const voltage = result.transient!.voltage('out');
    const at = (target: number) => {
      const i = Array.from(time).findIndex(t => t >= target);
      expect(i).toBeGreaterThan(0);
      const fraction = (target - time[i - 1]) / (time[i] - time[i - 1]);
      return voltage[i - 1] + fraction * (voltage[i] - voltage[i - 1]);
    };
    if (tlev === 2) {
      // ngspice-47, benchmarks/diode-tlev2/transient-oracle.cir; absolute volts.
      for (const [target, expected] of [[1.2e-6, -0.984531151039049], [2e-6, -0.909145211138774], [2.8e-6, -0.840671712990558]]) {
        expect(Math.abs(at(target) - expected)).toBeLessThan(0.001);
      }
    }
    return at(2e-6);
  }));
  for (const other of [outputs[0], outputs[1]]) {
    expect(Math.abs(outputs[2] - other)).toBeGreaterThan(1e-4);
  }
});
