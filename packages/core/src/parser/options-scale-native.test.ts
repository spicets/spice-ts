import { describe, expect, it } from 'vitest';
import { MOSFET } from '../devices/mosfet.js';
import { parse } from './index.js';

describe('native .options scale literals', () => {
  it('uses the ngspice value of an embedded suffix for MOS geometry', () => {
    const circuit = parse(`native scale regression
.options scale=1u5
M1 d g 0 0 nn W=10 L=1
.model nn nmos level=1
.end`);
    expect(circuit.simulationOptions.scale).toBe(1e-6);
    const mos = circuit.compile().devices.find(device => device instanceof MOSFET);
    expect(mos).toBeDefined();
    expect(mos!.params.W / 1e-5).toBeCloseTo(1, 12);
    expect(mos!.params.L / 1e-6).toBeCloseTo(1, 12);
  });
});
