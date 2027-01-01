import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { MNAAssembler } from '../mna/assembler.js';
import { simulate } from '../simulate.js';
import { VDMOS } from './vdmos.js';
import { resolveVdmosModel } from './vdmos-model.js';

const { model } = resolveVdmosModel({ name: 'power', type: 'VDMOSN', params: { VTO: 1, KP: 0.1 } });

describe('VDMOS invalid effective temperature', () => {
  it.each([NaN, Infinity, -Infinity, -273.15, -300])('rejects %s without changing state', temperature => {
    const device = new VDMOS('M1', [0, 1, 2, 0, 1, 2, 2], model, {});
    const before = device.evaluateChannel(3, 2);
    const stamp = () => {
      const mna = new MNAAssembler(3, 0);
      mna.solution.set([0, 0, 0]);
      device.stamp(mna.getStampContext());
      return [Array.from(mna.b), ...[0, 1, 2].map(index => mna.G.getRow(index))];
    };
    const beforeStamp = stamp();
    expect(() => device.setTemperature(temperature)).toThrowError(expect.objectContaining({
      code: 'INVALID_CIRCUIT', message: expect.stringContaining('M1'),
    }));
    expect(device.getTemperature()).toBe(27);
    expect(device.evaluateChannel(3, 2)).toEqual(before);
    expect(stamp()).toEqual(beforeStamp);
    device.setTemperature(40);
    expect(device.getTemperature()).toBe(40);
  });

  it('checks effective temperature, including finite addition overflow', () => {
    const device = new VDMOS('M1', [0, 1, 2, 0, 1, 2, 2], model, { DTEMP: Number.MAX_VALUE });
    expect(() => device.setTemperature(Number.MAX_VALUE)).toThrow(InvalidCircuitError);
    expect(device.getTemperature()).toBe(27);
    device.setTemperature(40);
    expect(device.getTemperature()).toBe(40);
  });

  it('preserves TEMP override and TEMP plus DTEMP precedence', () => {
    const explicit = new VDMOS('M1', [0, 1, 2, 0, 1, 2, 2], model, { TEMP: 75 });
    explicit.setTemperature(-300);
    expect(explicit.getTemperature()).toBe(-300);
    const both = new VDMOS('M2', [0, 1, 2, 0, 1, 2, 2], model, { TEMP: -300, DTEMP: 10 });
    expect(() => both.setTemperature(-300)).toThrow(InvalidCircuitError);
    both.setTemperature(40);
    expect(both.getTemperature()).toBe(40);
  });

  it.each(['TEMP=-300', 'DTEMP=-400'])('rejects invalid public simulation %s', async instance => {
    const deck = `VDMOS invalid temperature
Vd d 0 2
Vg g 0 3
M1 d g 0 power ${instance}
.model power VDMOSN (VTO=1 KP=0.1)
.op
.end`;
    await expect(simulate(deck)).rejects.toBeInstanceOf(InvalidCircuitError);
  });

  it('rejects an invalid temperature during a public sweep', async () => {
    const deck = `VDMOS invalid sweep
Vd d 0 2
Vg g 0 3
M1 d g 0 power
.model power VDMOSN (VTO=1 KP=0.1)
.dc TEMP -300 -200 100
.end`;
    await expect(simulate(deck)).rejects.toBeInstanceOf(InvalidCircuitError);
  });

  it('returns valid temperature sweep points when the original ambient is deferred', async () => {
    const deck = `VDMOS deferred sweep
Vd d 0 2
Vg g 0 3
M1 d g 0 power DTEMP=-310
.model power VDMOSN (VTO=1 KP=0.1)
.dc TEMP 100 200 100
.end`;
    const sweep = (await simulate(deck)).dcSweep!;
    expect(Array.from(sweep.sweepValues)).toEqual([100, 200]);
    for (const [index, temp] of [100, 200].entries()) {
      const op = await simulate(deck.replace('.dc TEMP 100 200 100', `.options TEMP=${temp}\n.op`));
      expect(sweep.current('Vd')[index]).toBeCloseTo(op.dc!.current('Vd'), 10);
    }
  });

  it('allows an offset invalid at nominal when actual ambient makes it valid', async () => {
    const deck = `VDMOS valid effective temperature
Vd d 0 2
Vg g 0 3
M1 d g 0 power DTEMP=-350
.model power VDMOSN (VTO=1 KP=0.1)
.options TEMP=100
.op
.end`;
    const result = await simulate(deck);
    expect(Number.isFinite(result.dc!.current('Vd'))).toBe(true);
  });
});
