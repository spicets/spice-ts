import { describe, expect, it, vi } from 'vitest';
import * as parser from '../parser/index.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

const ports = (p: string, n: string) => [{ name: 'p', net: p }, { name: 'n', net: n }];
function doc(polarity: 'NJF' | 'PJF'): SpiceTsCircuitDocumentV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.001 } }],
    subcircuits: [{ name: 'CELL', ports: ['d', 'g', 's'], components: [
      { type: 'J', id: 'J1', name: 'J1', model: 'JM', ports: [{ name: '2', net: 's' }, { name: '0', net: 'd' }, { name: '1', net: 'g' }], params: { AREA: 2, M: 3 } },
    ] }, { name: 'CELL2', ports: ['d', 'g', 's'], components: [
      { type: 'J', id: 'J1', name: 'J1', model: 'JM', ports: [{ name: '0', net: 'd' }, { name: '1', net: 'g' }, { name: '2', net: 's' }], params: { AREA: 1, M: 1 } },
    ] }], circuit: { nets: ['supply', 'gate', 'out1', 'out2'], components: [
      { type: 'V', id: 'Vd', name: 'Vd', ports: ports('supply', '0'), params: { dc: 3 * sign } },
      { type: 'V', id: 'Vg', name: 'Vg', ports: ports('gate', '0'), params: { waveform: 'pulse', v1: -2 * sign, v2: 0, delay: 0.0001, rise: 0.00001, fall: 0.00001, width: 0.0003, period: 0.001 } },
      { type: 'R', id: 'R1', name: 'R1', ports: ports('supply', 'out1'), params: { resistance: 1000 } },
      { type: 'R', id: 'R2', name: 'R2', ports: ports('supply', 'out2'), params: { resistance: 2000 } },
      { type: 'C', id: 'C1', name: 'C1', ports: ports('out1', '0'), params: { capacitance: 1e-7 } },
      { type: 'C', id: 'C2', name: 'C2', ports: ports('out2', '0'), params: { capacitance: 1e-7 } },
      { type: 'X', id: 'X1', name: 'X1', subcircuit: 'CELL', ports: ['out1', 'gate', '0'].map((net, i) => ({ name: String(i), net })), params: {} },
      { type: 'X', id: 'X2', name: 'X2', subcircuit: 'CELL2', ports: ['out2', 'gate', '0'].map((net, i) => ({ name: String(i), net })), params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }] };
}
const native = (document: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document } });
const text = (polarity: 'NJF' | 'PJF'): SimulationRequestV1 => {
  const sign = polarity === 'NJF' ? 1 : -1;
  return { apiVersion: '1', input: { format: 'spice', source: `Vd supply 0 ${3 * sign}\nVg gate 0 PULSE(${-2 * sign} 0 0.0001 0.00001 0.00001 0.0003 0.001)\nR1 supply out1 1000\nR2 supply out2 2000\nC1 out1 0 1e-7\nC2 out2 0 1e-7\n.subckt CELL d g s\nJ1 d g s JM AREA=2 M=3\n.ends CELL\n.subckt CELL2 d g s\nJ1 d g s JM AREA=1 M=1\n.ends CELL2\nX1 out1 gate 0 CELL\nX2 out2 gate 0 CELL2\n.model JM ${polarity} LEVEL=1 VTO=-2 BETA=0.001\n.tran 0.00001 0.001\n.end` } };
};

describe('native JFET subcircuit transient', () => {
  it.each(['NJF', 'PJF'] as const)('matches independent %s text vectors', async polarity => {
    const request = native(doc(polarity)); const before = structuredClone(request);
    const spy = vi.spyOn(parser, 'parseTitlelessAsync');
    let actual;
    try { actual = await executeProtocolV1(request); expect(spy).not.toHaveBeenCalled(); expect(request).toEqual(before); }
    finally { spy.mockRestore(); }
    if (!actual.ok) throw new Error(JSON.stringify(actual.error));
    const repeat = await executeProtocolV1(request); if (!repeat.ok) throw new Error(JSON.stringify(repeat.error)); expect(repeat.data).toEqual(actual.data);
    const reference = await executeProtocolV1(text(polarity));
    if (!reference.ok) throw new Error(JSON.stringify(reference.error));
    const a = actual.data.analyses[0], b = reference.data.analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS.length).toBeGreaterThanOrEqual(12); expect(a.timeS.length).toBe(b.timeS.length);
    let timeMax = 0;
    a.timeS.forEach((v, i) => { expect(Number.isFinite(v)).toBe(true); timeMax = Math.max(timeMax, Math.abs(v - b.timeS[i]!)); });
    expect(timeMax).toBeLessThanOrEqual(1e-15);
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort()); let max = 0;
      for (const key of Object.keys(a[field])) { const av = a[field][key]!, bv = b[field][key]!; expect(av.length).toBe(a.timeS.length); expect(av.length).toBe(bv.length); av.forEach((v, i) => { expect(Number.isFinite(v) && Number.isFinite(bv[i]!)).toBe(true); const error = Math.abs(v - bv[i]!); max = Math.max(max, error); expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(bv[i]!)); }); }
      console.info(`${polarity} ${field} samples=${a.timeS.length} vectors=${Object.keys(a[field]).length} maxAbs=${max}`);
    }
    expect(Math.max(...a.voltagesV.out1!.map(v => Math.abs(v - a.voltagesV.out1![0]!)))).toBeGreaterThan(0.01);
    const unscaled = doc(polarity); unscaled.subcircuits[0]!.components[0]!.params = { AREA: 1, M: 1 };
    const control = await executeProtocolV1(native(unscaled));
    if (!control.ok || control.data.analyses[0]?.type !== 'tran') throw new Error('control transient required');
    expect(Math.abs(Math.min(...a.voltagesV.out1!.map(Math.abs)) - Math.min(...control.data.analyses[0].voltagesV.out1!.map(Math.abs)))).toBeGreaterThan(0.01);
    console.info(`${polarity} samples=${a.timeS.length} timeMax=${timeMax}`);
  });
  it.each(['V', 'I'] as const)('accepts native top-level %s source nets containing $', async type => {
    const d = doc('NJF');
    if (type === 'V') {
      d.circuit.nets = d.circuit.nets.map(net => net === 'supply' ? 'rail$1' : net);
      for (const component of d.circuit.components) for (const port of component.ports) if (port.net === 'supply') port.net = 'rail$1';
    } else {
      d.circuit.nets.push('rail$1');
      d.circuit.components.push({ type: 'I', id: 'I1', name: 'I1', ports: ports('rail$1', '0'), params: { dc: 0 } });
      d.circuit.components.push({ type: 'R', id: 'R3', name: 'R3', ports: ports('rail$1', 'out1'), params: { resistance: 1000 } });
    }
    const result = await executeProtocolV1(native(d));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const analysis = result.data.analyses[0];
    if (analysis?.type !== 'tran') throw new Error('transient required');
    expect(analysis.voltagesV['rail$1']).toBeDefined();
    expect(Math.max(...analysis.voltagesV.out1!.map(Math.abs))).toBeGreaterThan(0.01);
  });
  it.each([
    ['unsafe body source token', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'I', id: 'Ibad', name: 'Ibad', ports: ports('rail$1', '0'), params: { dc: 1 } }); }, '/input/document/subcircuits/0/components/1/ports'],
    ['null top-level source ports', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.ports = null as never; }, '/input/document/circuit/components/1/ports'],
    ['null body source ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'I', id: 'Ibad', name: 'Ibad', ports: null as never, params: { dc: 1 } }); }, '/input/document/subcircuits/0/components/1/ports'],
    ['short body source ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'I', id: 'Ibad', name: 'Ibad', ports: ports('g', '0').slice(0, 1), params: { dc: 1 } }); }, '/input/document/subcircuits/0/components/1/ports'],
    ['short top-level source ports', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[0]!.ports.pop(); }, '/input/document/circuit/components/0/ports'],
    ['invalid body source net', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'V', id: 'Vbad', name: 'Vbad', ports: ports('bad net', '0'), params: { dc: 1 } }); }, '/input/document/subcircuits/0/components/1/ports'],
    ['null source params', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[0]!.params = null as never; }, '/input/document/circuit/components/0/params'],
    ['missing source params', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[0]!.params = undefined as never; }, '/input/document/circuit/components/0/params'],
    ['null body source params', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'I', id: 'Ibad', name: 'Ibad', ports: ports('g', '0'), params: null as never }); }, '/input/document/subcircuits/0/components/1/params'],
    ['array source params', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[0]!.params = [] as never; }, '/input/document/circuit/components/0/params'],
    ['start at stop', (d: SpiceTsCircuitDocumentV1) => { const a = d.analyses[0]!; if (a.type === 'tran') a.startTime = a.stopTime; }, '/input/document/analyses/0/startTime'],
    ['non-finite stop', (d: SpiceTsCircuitDocumentV1) => { const a = d.analyses[0]!; if (a.type === 'tran') a.stopTime = Infinity; }, '/input/document/analyses/0/stopTime'],
    ['zero max timestep', (d: SpiceTsCircuitDocumentV1) => { const a = d.analyses[0]!; if (a.type === 'tran') a.maxTimestep = 0; }, '/input/document/analyses/0/maxTimestep'],
    ...(['timestep', 'stopTime', 'maxTimestep', 'startTime'] as const).map(field => [field, (d: SpiceTsCircuitDocumentV1) => { const a = d.analyses[0]!; if (a.type === 'tran') a[field] = -1; }, `/input/document/analyses/0/${field}`] as const),
    ['level 2', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.LEVEL = 2; }, '/input/document/subcircuits/0/components/0/model'],
    ['duplicate model', (d: SpiceTsCircuitDocumentV1) => { d.models.push(structuredClone(d.models[0]!)); }, '/input/document/subcircuits/0/components/0/model'],
    ['model value', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.BETA = 'bad'; }, '/input/document/models/0/params/BETA'],
    ['local model', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.models = [structuredClone(d.models[0]!)]; }, '/input/document/subcircuits/0/models'],
    ['ports', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[6]!.ports.pop(); }, '/input/document/circuit/components/6/ports'],
    ['sweep', (d: SpiceTsCircuitDocumentV1) => { d.temperatureSweep = { values: [27] }; }, '/input/document/analyses/0/type'],
    ['nested instance', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'X', id: 'Xnested', name: 'Xnested', subcircuit: 'CELL2', ports: [], params: {} }); }, '/input/document/subcircuits/0/components/1/type'],
    ['body source', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'V', id: 'Vbad', name: 'Vbad', ports: ports('g', '0'), params: { waveform: 'pulse', v1: 0, v2: 1, delay: 0, rise: 0, fall: 0, width: 1, period: -1 } }); }, '/input/document/subcircuits/0/components/1/params/period'],
    ['pulse period', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.params.period = -1; }, '/input/document/circuit/components/1/params/period'],
    ['unknown waveform', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.params.waveform = 'bogus'; }, '/input/document/circuit/components/1/params/waveform'],
  ] as const)('rejects %s with a pointer', async (_label, mutate, path) => {
    const d = doc('NJF'); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
  });
  it('retains limits and cancellation', async () => {
    const request = native(doc('NJF')); request.options = { limits: { maxResultPoints: 2 } };
    expect(await executeProtocolV1(request)).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxResultPoints' } } });
    const controller = new AbortController(); controller.abort();
    expect(await executeProtocolV1(native(doc('NJF')), { signal: controller.signal })).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });
});
