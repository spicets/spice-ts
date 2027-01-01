import { describe, expect, it } from 'vitest';
import { solveDCOperatingPoint } from '../analysis/dc.js';
import { solveDCSweep } from '../analysis/dc-sweep.js';
import { Circuit } from '../circuit.js';
import { InvalidCircuitError } from '../errors.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions } from '../types.js';
import { MOS3, resolveMOS3Model } from './mos3.js';

const invalid = [NaN, Infinity, -Infinity, -273.15, -300];
const deck = (level: 3 | 9, instance = '', options = '') => `MOS temperature
VD d 0 2
VG g 0 2
M1 d g 0 0 mod W=10u L=2u ${instance}
.model mod nmos (level=${level} vto=0.7 kp=50u)
${options}
.op
.end`;

describe.each([3, 9] as const)('MOS level %i effective temperature', level => {
  const model = () => resolveMOS3Model('m', {}, 1, level);
  it.each(invalid)('rejects invalid setter input %s without changing state', value => {
    const device = new MOS3('M1', [1, 2, 0, 0], model(), {});
    expect(() => device.setTemperature(value)).toThrow(InvalidCircuitError);
    expect(device.getTemperature()).toBe(27);
  });
  it.each(invalid)('rejects invalid constructor TEMP %s', value => {
    expect(() => new MOS3('M1', [1, 2, 0, 0], model(), { TEMP: value })).toThrow(InvalidCircuitError);
  });
  it.each([NaN, Infinity, -Infinity, -300.15, -327])('rejects invalid constructor DTEMP %s', value => {
    expect(() => new MOS3('M1', [1, 2, 0, 0], model(), { DTEMP: value })).toThrow(InvalidCircuitError);
  });
  it('uses explicit TEMP before circuit temperature and DTEMP on direct setters', () => {
    const device = new MOS3('M1', [1, 2, 0, 0], model(), { TEMP: 50, DTEMP: NaN });
    for (const value of invalid) expect(() => device.setTemperature(value)).not.toThrow();
  });
  it.each(invalid)('rejects programmatic instance TEMP %s during compilation', value => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'mod', type: 'NMOS', params: { LEVEL: level } });
    circuit.addMOSFET('M1', 'd', 'g', '0', 'mod', { TEMP: value, W: 10e-6, L: 2e-6 });
    expect(() => circuit.compile()).toThrow(InvalidCircuitError);
  });
  it.each(invalid)('rejects a bad circuit temperature %s through the public API', value => {
    const circuit = parse(deck(level, 'TEMP=50'));
    expect(() => circuit.setTemperature(value)).toThrow(InvalidCircuitError);
  });
  it.each(['TEMP=-273.15', 'TEMP=-300', 'DTEMP=-300.15', 'DTEMP=-327'])('rejects invalid %s in compile and simulate', async instance => {
    const text = deck(level, instance);
    expect(() => parse(text).compile()).toThrow(InvalidCircuitError);
    await expect(simulate(text)).rejects.toBeInstanceOf(InvalidCircuitError);
  });
  it('rejects an invalid offset after a valid prior operating point', () => {
    const compiled = parse(deck(level, 'DTEMP=-100', '.options TEMP=50')).compile();
    const device = compiled.devices.find(device => device instanceof MOS3);
    expect(device).toBeInstanceOf(MOS3);
    if (!(device instanceof MOS3)) throw new Error('MOS3 not found');
    const options = resolveOptions(compiled.simulationOptions);
    const current = () => solveDCOperatingPoint(compiled, options).result.current('VD');
    const before = current();
    expect(() => device.setTemperature(-173.15)).toThrow(InvalidCircuitError);
    expect(device.getTemperature()).toBe(50);
    expect(current()).toBe(before);
  });
  it('preserves TEMP precedence and restores the circuit temperature after sweeps', () => {
    const compiled = parse(deck(level, 'TEMP=50 DTEMP=-500', '.options TEMP=40')).compile();
    const device = compiled.devices.find(device => device instanceof MOS3);
    if (!(device instanceof MOS3)) throw new Error('MOS3 not found');
    const options = resolveOptions(compiled.simulationOptions);
    const before = solveDCOperatingPoint(compiled, options).result.current('VD');
    for (let i = 0; i < 2; i++) {
      solveDCSweep(compiled, { type: 'dc', source: 'TEMP', start: 20, stop: 80, step: 30 }, options);
      expect(device.getTemperature()).toBe(40);
      expect(solveDCOperatingPoint(compiled, options).result.current('VD')).toBe(before);
    }
  });
  it('retains the omitted TEMP nominal default', async () => {
    const implicit = await simulate(deck(level));
    const explicit = await simulate(deck(level, 'TEMP=27'));
    expect(implicit.dc!.current('VD')).toBe(explicit.dc!.current('VD'));
  });
});
