import { expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { MNAAssembler } from '../mna/assembler.js';
import { MES } from './mes.js';

it('uses native junction and fixed initialization biases for MES OFF', () => {
  const compiled = parse(`MES initialization
Vd d 0 1
Vg g 0 0
Z1 d g 0 ZM
.model ZM NMF(LEVEL=1 VTO=-2 BETA=1m)
.op
.end`).compile();
  const original = compiled.devices.find(device => device instanceof MES)!;
  const stamp = (off: boolean, phase: 'junction' | 'fixed' | 'floating', vd: number, vg: number) => {
    const instance = { ...original.instance, OFF: off };
    const device = new MES(original.name, original.nodes, original.model, instance);
    const assembler = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
    assembler.solution[original.nodes[0]] = vd;
    assembler.solution[original.nodes[1]] = vg;
    assembler.operatingPointPhase = phase;
    device.stamp(assembler.getStampContext());
    return Array.from(assembler.b);
  };
  expect(original.initializesOperatingPoint).toBe(true);
  // At vds=0, Statz gives gds = beta * vgst² / (1 + B*vgst) * alpha.
  // Gdd + Gdg cancels the gate-drain diode conductance independently.
  for (const [off, vgst] of [[true, 2], [false, 1]] as const) {
    const device = new MES(original.name, original.nodes, original.model, { ...original.instance, OFF: off });
    const assembler = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
    assembler.operatingPointPhase = 'junction';
    device.stamp(assembler.getStampContext());
    const [drain, gate] = original.nodes;
    const expectedGds = 0.001 * vgst * vgst / (1 + 0.3 * vgst) * 2;
    expect(assembler.G.get(drain, drain) + assembler.G.get(drain, gate)).toBeCloseTo(expectedGds, 14);
  }
  expect(stamp(true, 'junction', 1, 0)).toEqual(stamp(true, 'fixed', 1, 0));
  expect(stamp(false, 'junction', 1, 0)).toEqual(stamp(false, 'floating', 0, -1));
  expect(stamp(true, 'junction', 1, 0)).toEqual(stamp(true, 'floating', 0, 0));
  expect(stamp(true, 'junction', 1, 0)).not.toEqual(stamp(false, 'junction', 1, 0));
  expect(stamp(false, 'fixed', 1, 0)).toEqual(stamp(false, 'floating', 1, 0));
  expect(stamp(true, 'floating', 1, 0)).toEqual(stamp(false, 'floating', 1, 0));
});
