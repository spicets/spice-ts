import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions } from '../types.js';
import { solveDCSweep } from '../analysis/dc-sweep.js';
import { solveStep } from '../analysis/step.js';
import { HFET1 } from './hfet1.js';

const deck = (instance: string, temperature = 40) => `HFET temperature sweep
VD d 0 0.1
VG g 0 0.1
Z1 d g 0 h L=1u W=10u ${instance}
.model h nhfet level=5 mu=0.4 kmu=0.001 js1s=0 js1d=0
.temp ${temperature}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.end`;

describe('HFET1 compiled temperature sweeps', () => {
  it.each(['', 'TEMP=50', 'DTEMP=10', 'TEMP=50 DTEMP=10'])('updates and restores instance %s', async instance => {
    const compiled = parse(deck(instance)).compile();
    const device = compiled.devices.find(device => device instanceof HFET1)!;
    const before = { ...device.instance };
    const sweep = solveDCSweep(compiled, { type: 'dc', source: 'TEMP', start: -15, stop: 85, step: 50 }, resolveOptions());
    expect(device.instance).toEqual(before);
    expect(device.getCircuitTemperature()).toBe(40);
    const steps = solveStep(compiled, { type: 'step', param: 'TEMP', sweepMode: 'list', values: [-15, 35, 85] }, undefined, []);
    expect(device.instance).toEqual(before);
    expect(device.getCircuitTemperature()).toBe(40);
    for (const [index, temp] of [-15, 35, 85].entries()) {
      const reference = await simulate(deck(instance, temp));
      const expected = reference.dc!.current('VD');
      expect(sweep.current('VD')[index]).toBeCloseTo(expected, 12);
      expect(steps[index].dc!.current('VD')).toBeCloseTo(expected, 12);
    }
  });

  it('restores the original circuit temperature after an invalid sweep point', () => {
    const compiled = parse(deck('DTEMP=10')).compile();
    const device = compiled.devices.find(device => device instanceof HFET1)!;
    const before = { ...device.instance };
    expect(() => solveDCSweep(compiled, { type: 'dc', source: 'TEMP', start: 35, stop: 1000, step: 965 }, resolveOptions()))
      .toThrow(/effective mobility/);
    expect(device.instance).toEqual(before);
  });
});
