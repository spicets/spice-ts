import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { BSIM4 } from './device.js';
import { setupBsim4Instance, setupBsim4Model } from './setup.js';
import { preprocessBsim4 } from './temp.js';

describe('BSIM4 TEMPMOD=2 static path', () => {
  it('simulates a public NMOS operating point at 85 C', async () => {
    const result = await simulate(`Original MIT BSIM4 TEMPMOD=2 OP
.model DUT NMOS LEVEL=54 VERSION=4.8.2 TEMPMOD=2 UA1=0.001 UB1=0.002 UC1=-0.001 AT=0.001 PRT=0.002 RDSW=100
Vd d 0 0.7
Vg g 0 1.1
Vs s 0 0
Vb b 0 -0.2
M1 d g s b DUT L=1u W=4u NF=2 M=1
.temp 85
.op
.end
`);
    expect(Number.isFinite(result.dc!.current('Vd'))).toBe(true);
  });
  it.each(['.tran 1n 2n'])('rejects unported %s analysis', async analysis => {
    const deck = `Original MIT BSIM4 TEMPMOD=2 analysis boundary
.model DUT NMOS LEVEL=54 VERSION=4.8.2 TEMPMOD=2
Vd d 0 0.7
Vg g 0 1.1
M1 d g 0 0 DUT L=1u W=4u
${analysis}
.end
`;
    await expect(simulate(deck)).rejects.toThrow('TEMPMOD=2 is supported only in OP/DC and quasi-static AC');
  });
  it('isolates model instances and restores TNOM after temperature changes', () => {
    const card = { version: '4.8.2', tempmod: 2, tnom: 27, ua1: 0.001, at: 0.001, prt: 0.002, rdsw: 100 };
    const model = setupBsim4Model(card);
    const nodes = { d: 1, g: 2, s: 0, b: 0 };
    const first = setupBsim4Instance(model, { l: 1e-6, w: 4e-6, nf: 2 }, nodes);
    const second = setupBsim4Instance(model, { l: 0.6e-6, w: 3e-6, nf: 1, m: 3 }, nodes);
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
});
