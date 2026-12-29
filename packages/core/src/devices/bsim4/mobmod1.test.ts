import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { BSIM4 } from './device.js';
import { setupBsim4Model, setupBsim4Instance } from './setup.js';
import { preprocessBsim4 } from './temp.js';

describe('BSIM4 MOBMOD=1 static path', () => {
  it('accepts a static operating point', async () => {
    const result = await simulate(`Original MIT BSIM4 MOBMOD=1 OP
.model DUT NMOS LEVEL=54 VERSION=4.8.2 MOBMOD=1 UA=1e-9 UB=1e-19 UC=-0.0465 UA1=4.31e-9 UB1=-7.61e-18 UC1=-0.056
Vd d 0 0.7
Vg g 0 1.1
Vs s 0 0
Vb b 0 -0.2
M1 d g s b DUT L=1u W=4u
.temp 85
.op
.end
`);
    expect(Number.isFinite(result.dc!.current('Vd'))).toBe(true);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n'])('rejects %s explicitly', async analysis => {
    await expect(simulate(`BSIM4 mobility boundary\n.model DUT NMOS LEVEL=54 MOBMOD=1\nVd d 0 0.7\nVg g 0 1.1\nM1 d g 0 0 DUT L=1u W=4u\n${analysis}\n.end\n`)).rejects.toThrow('MOBMOD=1 is supported only in OP/DC');
  });
  it('isolates instances and restores nominal temperature', () => {
    const card = { version: '4.8.2', mobmod: 1, tnom: 27, uc: -0.0465, uc1: -0.056 };
    const model = setupBsim4Model(card);
    const nodes = { d: 1, g: 2, s: 0, b: 0 };
    const first = setupBsim4Instance(model, { l: 1e-6, w: 4e-6, nf: 2 }, nodes);
    const second = setupBsim4Instance(model, { l: 0.6e-6, w: 3e-6, m: 3 }, nodes);
    const nominal = preprocessBsim4(model, first, 300.15);
    const hot = preprocessBsim4(model, second, 358.15);
    expect(preprocessBsim4(model, first, 300.15)).toEqual(nominal);
    expect(preprocessBsim4(model, second, 358.15)).toEqual(hot);
    const device = new BSIM4('M', [0, 1, -1, -1], card, { l: 1e-6, w: 4e-6, nf: 2 }, 1);
    const bias = { vgs: 1.1, vds: 0.7, vbs: -0.2 };
    device.setTemperature(27);
    const original = device.evaluate(bias);
    device.setTemperature(85);
    expect(device.evaluate(bias).ids).not.toBe(original.ids);
    device.setTemperature(27);
    expect(device.evaluate(bias)).toEqual(original);
  });
  it('keeps the default identical to explicit MOBMOD=0 and rejects other modes', () => {
    expect(setupBsim4Model({}).values).toEqual(setupBsim4Model({ mobmod: 0 }).values);
    for (const mobmod of [-1, 2, 3, 4, 5, 6, 7]) expect(() => setupBsim4Model({ mobmod })).toThrow();
  });
});
