import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { MNAAssembler } from '../mna/assembler.js';
import { JFET } from './jfet.js';

function stamp(vg: number, vd: number) {
  const a = new MNAAssembler(2, 0);
  a.solution[0] = vd;
  a.solution[1] = vg;
  new JFET('J1', [0, 1, -1], { LEVEL: 2, XI: 5 }, 1).stamp(a.getStampContext());
  return { current: a.G.get(0, 0) * vd + a.G.get(0, 1) * vg - a.b[0], gm: a.G.get(0, 1) };
}

describe('JFET forward junction', () => {
  it('matches the repeated ngspice-47 MXI=0 operating point', async () => {
    const result = await simulate(`JFET forward junction\nVd d 0 -2\nVg g 0 -0.5\nJ1 d g 0 JM\n.model JM NJF LEVEL=2 XI=5 CGS=0 CGD=0\n.op\n.end`);
    expect(result.dc!.current('Vd')).toBeCloseTo(44708.16872643647, 2);
  });
  it('stamps the derivative of forward current above exponent 40', () => {
    const h = 1e-5;
    const derivative = (stamp(-0.5 + h, -2).current - stamp(-0.5 - h, -2).current) / (2 * h);
    expect(Math.abs(stamp(-0.5, -2).gm - derivative) / Math.abs(derivative)).toBeLessThan(1e-4);
  });
});
