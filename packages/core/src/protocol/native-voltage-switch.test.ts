import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function document(control = 0): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'SWM', type: 'SW', params: { RON: 100, ROFF: 10000, VT: 1, VH: 0 } }], subcircuits: [],
    circuit: { nets: ['supply', 'out', 'control'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: 10 } },
      { type: 'V', id: 'VC', name: 'VC', ports: [{ name: 'p', net: 'control' }, { name: 'n', net: '0' }], params: { dc: control } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
      { type: 'S', id: 'S1', name: 'S1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'out' }, { name: 'ctrlP', net: 'control' }, { name: 'ctrlN', net: '0' }], model: 'SWM', params: {} },
    ] }, analyses: [{ type: 'op' }] };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
function text(control: number, sweep = false, vh = 0, on = false): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice', source: `V1 supply 0 10\nVC control 0 ${control}\nR1 out 0 1000\nS1 supply out control 0 SWM ${on ? 'ON' : 'OFF'}\n.model SWM SW RON=100 ROFF=10000 VT=1 VH=${vh}\n${sweep ? '.dc VC 0 2 0.5' : '.op'}` } };
}
function compare(a: number, b: number): number {
  expect(Number.isFinite(a)).toBe(true);
  expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(b));
  return Math.abs(a - b);
}

describe('native voltage switches', () => {
  it('solves a switched divider', async () => {
    const result = (await simulateProtocolV1(native(document()))).analyses[0];
    if (result?.type !== 'op') throw new Error('expected op');
    expect(result.voltagesV.out).toBeCloseTo(10 / 11, 7);
  });
  it.each([0, 2])('matches text and the analytic divider at control=%s', async control => {
    const a = (await simulateProtocolV1(native(document(control)))).analyses[0];
    const b = (await simulateProtocolV1(text(control))).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected op');
    let max = 0;
    for (const key of Object.keys(b.voltagesV)) max = Math.max(max, compare(a.voltagesV[key]!, b.voltagesV[key]!));
    for (const key of Object.keys(b.currentsA)) max = Math.max(max, compare(a.currentsA[key]!, b.currentsA[key]!));
    expect(Object.keys(a.voltagesV).sort()).toEqual(Object.keys(b.voltagesV).sort());
    expect(Object.keys(a.currentsA).sort()).toEqual(Object.keys(b.currentsA).sort());
    const expected = 10 * 1000 / (1000 + (control ? 100 : 10000));
    compare(a.voltagesV.out!, expected);
    compare(a.currentsA.V1!, -expected / 1000);
    console.info(`control=${control} expected=${expected} actual=${a.voltagesV.out} current=${a.currentsA.V1} maxError=${max}`);
  });
  it('matches every text sweep vector across the threshold', async () => {
    const doc = document();
    doc.analyses = [{ type: 'dc', source: 'VC', start: 0, stop: 2, step: 0.5 }];
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1(text(0, true))).analyses[0];
    if (a?.type !== 'dc' || b?.type !== 'dc') throw new Error('expected dc');
    expect(a.axis.values).toEqual(b.axis.values);
    expect(Object.keys(a.voltagesV).sort()).toEqual(Object.keys(b.voltagesV).sort());
    expect(Object.keys(a.currentsA).sort()).toEqual(Object.keys(b.currentsA).sort());
    let max = 0;
    for (const [key, values] of Object.entries(b.voltagesV)) values.forEach((v, i) => { max = Math.max(max, compare(a.voltagesV[key]![i]!, v)); });
    for (const [key, values] of Object.entries(b.currentsA)) values.forEach((v, i) => { max = Math.max(max, compare(a.currentsA[key]![i]!, v)); });
    expect(a.voltagesV.out![0]).toBeLessThan(1);
    expect(a.voltagesV.out!.at(-1)).toBeGreaterThan(9);
    console.info(`sweep native/text maxError=${max}`);
  });
  it.each([false, true])('preserves initiallyOn=%s within nonzero hysteresis', async on => {
    const doc = document(1);
    doc.models[0]!.params.VH = 0.5;
    doc.circuit.components[3]!.params.initiallyOn = on;
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1(text(1, false, 0.5, on))).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected op');
    compare(a.voltagesV.out!, b.voltagesV.out!);
    compare(a.voltagesV.out!, 10000 / (1000 + (on ? 100 : 10000)));
  });
  it('accepts modelName convention and reordered named ports', async () => {
    const doc = document(2), sw = doc.circuit.components[3]!;
    delete sw.model;
    sw.params.modelName = 'swm';
    sw.ports.reverse();
    const result = (await simulateProtocolV1(native(doc))).analyses[0];
    if (result?.type !== 'op') throw new Error('expected op');
    compare(result.voltagesV.out!, 10000 / 1100);
  });
  it.each([
    ['missing model', (d: SpiceTsCircuitDocumentV1) => { delete d.circuit.components[3]!.model; }, '/input/document/circuit/components/3/model'],
    ['wrong model', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.type = 'D'; }, '/input/document/circuit/components/3/model'],
    ['ports', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[3]!.ports[0]!.name = 'n'; }, '/input/document/circuit/components/3/ports'],
    ['unknown instance parameter', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[3]!.params.bad = 1; }, '/input/document/circuit/components/3/params/bad'],
    ['initial state', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[3]!.params.initiallyOn = 1; }, '/input/document/circuit/components/3/params/initiallyOn'],
    ['nonfinite model', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.RON = Infinity; }, '/input/document/models/0/params/RON'],
    ['unknown model parameter', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.foo = 1; }, '/input/document/models/0/params/foo'],
    ['unsupported analysis', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 2 }]; }, '/input/document/analyses/0/type'],
    ['invalid sweep source', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'dc', source: 'R1', start: 0, stop: 2, step: 1 }]; }, '/input/document/analyses/0/source'],
  ] as const)('rejects %s with structured path', async (_label, mutate, path) => {
    const doc = document(); mutate(doc);
    expect(await executeProtocolV1(native(doc))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
  });
});
