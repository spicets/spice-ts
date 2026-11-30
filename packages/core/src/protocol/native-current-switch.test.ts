import { describe, expect, it, vi } from 'vitest';
import { Circuit } from '../circuit.js';
import * as parser from '../parser/index.js';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function document(control = 0, sweep = false, initiallyOn = false, ih = 0): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'WM', type: 'CSW', params: { RON: 100, ROFF: 10000, IT: 0.001, IH: ih } }], subcircuits: [],
    circuit: { nets: ['supply', 'out', 'ctrl'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: 10 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
      { type: 'V', id: 'Vc', name: 'Vc', ports: [{ name: 'p', net: '0' }, { name: 'n', net: 'ctrl' }], params: { dc: -control } },
      { type: 'R', id: 'Rc', name: 'Rc', ports: [{ name: 'p', net: '0' }, { name: 'n', net: 'ctrl' }], params: { resistance: 1000 } },
      { type: 'W', id: 'W1', name: 'W1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], model: 'WM', params: { controlSource: 'Vc', initiallyOn } },
    ] }, analyses: sweep ? [{ type: 'dc', source: 'Vc', start: 0, stop: -2, step: -0.25 }] : [{ type: 'op' }],
  };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
function text(control: number, sweep: boolean, initiallyOn = false, ih = 0): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice', source: `V1 supply 0 10\nR1 supply out 1000\nVc 0 ctrl ${-control}\nRc 0 ctrl 1000\nW1 out 0 Vc WM ${initiallyOn ? 'ON' : 'OFF'}\n.model WM CSW RON=100 ROFF=10000 IT=0.001 IH=${ih}\n${sweep ? '.dc Vc 0 -2 -0.25' : '.op'}` } };
}
function compare(a: Record<string, number | number[]>, b: Record<string, number | number[]>, label: string) {
  expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
  let max = 0;
  for (const key of Object.keys(a)) {
    const av = [a[key]!].flat(); const bv = [b[key]!].flat();
    expect(av.length).toBe(bv.length);
    av.forEach((v, i) => { const error = Math.abs(v - bv[i]!); max = Math.max(max, error); expect(error).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(bv[i]!)); });
  }
  console.info(`${label} max absolute error=${max}`);
}

describe('native current-controlled switch', () => {
  it.each([0, 2])('matches SPICE and analytic divider at control %s', async control => {
    const spy = vi.spyOn(Circuit.prototype, 'addCurrentSwitch');
    try {
      const a = (await simulateProtocolV1(native(document(control)))).analyses[0];
      expect(spy).toHaveBeenCalledWith('W1', 'out', '0', 'Vc', 'WM', false);
      const b = (await simulateProtocolV1(text(control, false))).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
      compare(a.voltagesV, b.voltagesV, 'OP voltages'); compare(a.currentsA, b.currentsA, 'OP currents');
      const r = control === 0 ? 10000 : 100;
      const voltage = 10 * r / (1000 + r); const current = -10 / (1000 + r);
      console.info(`control=${control} voltage expected=${voltage} actual=${a.voltagesV.out} current expected=${current} actual=${a.currentsA.V1}`);
      expect(a.voltagesV.out).toBeCloseTo(voltage, 7); expect(a.currentsA.V1).toBeCloseTo(current, 9);
    } finally { spy.mockRestore(); }
  });
  it('matches all SPICE sweep voltage and current vectors', async () => {
    const a = (await simulateProtocolV1(native(document(0, true)))).analyses[0];
    const b = (await simulateProtocolV1(text(0, true))).analyses[0];
    if (a?.type !== 'dc' || b?.type !== 'dc') throw new Error('expected DC');
    expect(a.axis.values).toEqual(b.axis.values); compare(a.voltagesV, b.voltagesV, 'DC voltages'); compare(a.currentsA, b.currentsA, 'DC currents');
    expect(a.voltagesV.out![0]!).toBeGreaterThan(a.voltagesV.out!.at(-1)!);
  });
  it.each([false, true])('forwards explicit initial state %s inside hysteresis', async state => {
    const spy = vi.spyOn(Circuit.prototype, 'addCurrentSwitch');
    const a = (await simulateProtocolV1(native(document(1, false, state, 0.0005)))).analyses[0];
    expect(spy).toHaveBeenCalledWith('W1', 'out', '0', 'Vc', 'WM', state);
    spy.mockRestore();
    const b = (await simulateProtocolV1(text(1, false, state, 0.0005))).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
    compare(a.voltagesV, b.voltagesV, `IH=${state}`);
    // The existing OP solver converges to OFF for both initial conditions here.
    expect(a.voltagesV.out!).toBeCloseTo(100 / 11, 7);
  });
  it('does not parse SPICE for native input and defaults initiallyOn to false', async () => {
    const parse = vi.spyOn(parser, 'parseTitlelessAsync');
    const add = vi.spyOn(Circuit.prototype, 'addCurrentSwitch');
    try {
      const d = document(); delete d.circuit.components[4]!.params.initiallyOn;
      await simulateProtocolV1(native(d));
      expect(parse).not.toHaveBeenCalled();
      expect(add).toHaveBeenCalledWith('W1', 'out', '0', 'Vc', 'WM', false);
    } finally { parse.mockRestore(); add.mockRestore(); }
  });
  it('resolves control and model references case-insensitively', async () => {
    const d = document(2); d.circuit.components[4]!.params.controlSource = 'vc'; d.circuit.components[4]!.model = 'wm';
    const a = (await simulateProtocolV1(native(d))).analyses[0];
    if (a?.type !== 'op') throw new Error('expected OP');
    expect(a.voltagesV.out!).toBeCloseTo(10 / 11, 7);
  });
  it.each([
    ['missing control', (d: SpiceTsCircuitDocumentV1) => { delete d.circuit.components[4]!.params.controlSource; }, '/params/controlSource'],
    ['unknown control', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[4]!.params.controlSource = 'missing'; }, '/params/controlSource'],
    ['wrong control', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[4]!.params.controlSource = 'R1'; }, '/params/controlSource'],
    ['missing model', (d: SpiceTsCircuitDocumentV1) => { delete d.circuit.components[4]!.model; }, '/model'],
    ['wrong model', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.type = 'SW'; }, '/model'],
    ['bad resistance', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.RON = -1; }, '/models/0/params/RON'],
    ['bad threshold', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.IT = 'x'; }, '/models/0/params/IT'],
    ['bad ports', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[4]!.ports.pop(); }, '/ports'],
    ['bad state', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[4]!.params.initiallyOn = 1; }, '/params/initiallyOn'],
    ['extra param', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[4]!.params.extra = 1; }, '/params/extra'],
    ['AC', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'ac', variation: 'lin', points: 1, startFreq: 1, stopFreq: 1 }]; }, '/analyses/0/type'],
    ['TRAN', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'tran', timestep: 1, stopTime: 10 }]; }, '/analyses/0/type'],
    ['current sweep', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'dc', source: 'R1', start: 0, stop: 1, step: 1 }]; }, '/analyses/0/source'],
    ['nested sweep', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'dc', source: 'Vc', start: 0, stop: 1, step: 1, secondary: { source: 'V1', start: 0, stop: 1, step: 1 } }]; }, '/analyses/0/secondary'],
    ['subcircuit switch', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits.push({ name: 'sub', ports: [], components: [d.circuit.components[4]!] }); }, '/subcircuits/0/components/0/type'],
  ] as const)('rejects %s with field diagnostics', async (_name, mutate, suffix) => {
    const d = document(); mutate(d); const result = await executeProtocolV1(native(d));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
    if (result.ok) throw new Error('expected error');
    expect(result.error.details?.path).toEqual(expect.stringContaining(suffix));
  });
});
