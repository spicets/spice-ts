import { describe, expect, it, vi } from 'vitest';
import * as parser from '../parser/index.js';
import { Circuit } from '../circuit.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

const ports = (p: string, n: string) => [{ name: 'p', net: p }, { name: 'n', net: n }];
function doc(on = false, reversed = false): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'WM', type: 'CSW', params: { RON: 100, ROFF: 10000, IT: 0.001, IH: 0.0002 } }],
    subcircuits: [{ name: 'CELL', ports: ['s', 'o', 'c'], components: [
      { type: 'V', id: 'Vsense', name: 'Vsense', ports: reversed ? ports('sense', 'c') : ports('c', 'sense'), params: { dc: 0 } },
      { type: 'R', id: 'Rc', name: 'Rc', ports: ports('sense', '0'), params: { resistance: 1000 } },
      { type: 'W', id: 'W1', name: 'W1', model: 'wm', ports: ports('s', 'o'), params: { controlSource: 'vSENSE', initiallyOn: on } },
    ] }], circuit: { nets: ['supply', 'out1', 'out2', 'control1', 'control2'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: ports('supply', '0'), params: { dc: 10 } },
      { type: 'V', id: 'VC1', name: 'VC1', ports: ports('control1', '0'), params: { waveform: 'pulse', v1: 0, v2: 2, delay: 0.0001, rise: 0.00001, fall: 0.00001, width: 0.0003, period: 0.001 } },
      { type: 'V', id: 'VC2', name: 'VC2', ports: ports('control2', '0'), params: { waveform: 'pulse', v1: 2, v2: 0, delay: 0.0002, rise: 0.00001, fall: 0.00001, width: 0.0003, period: 0.001 } },
      { type: 'R', id: 'R1', name: 'R1', ports: ports('out1', '0'), params: { resistance: 1000 } },
      { type: 'R', id: 'R2', name: 'R2', ports: ports('out2', '0'), params: { resistance: 1000 } },
      { type: 'X', id: 'X1', name: 'X1', subcircuit: 'CELL', ports: ['supply', 'out1', 'control1'].map((net, i) => ({ name: String(i), net })), params: {} },
      { type: 'X', id: 'X2', name: 'X2', subcircuit: 'CELL', ports: ['supply', 'out2', 'control2'].map((net, i) => ({ name: String(i), net })), params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }] };
}
const native = (document: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document } });
const text = (on: boolean, reversed: boolean): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source: `V1 supply 0 10\nVC1 control1 0 PULSE(0 2 0.0001 0.00001 0.00001 0.0003 0.001)\nVC2 control2 0 PULSE(2 0 0.0002 0.00001 0.00001 0.0003 0.001)\nR1 out1 0 1000\nR2 out2 0 1000\n.subckt CELL s o c\nVsense ${reversed ? 'sense c' : 'c sense'} 0\nRc sense 0 1000\nW1 s o vSENSE wm ${on ? 'ON' : 'OFF'}\n.ends CELL\nX1 supply out1 control1 CELL\nX2 supply out2 control2 CELL\n.model WM CSW RON=100 ROFF=10000 IT=0.001 IH=0.0002\n.tran 0.00001 0.001\n.end` } });

describe('native current switch subcircuit transient', () => {
  it.each([false, true])('matches full text vectors and isolates controllers, initiallyOn=%s', async on => {
    const request = native(doc(on)); const before = structuredClone(request); const spy = vi.spyOn(parser, 'parseTitlelessAsync'); const add = vi.spyOn(Circuit.prototype, 'addCurrentSwitch');
    let result;
    try { result = await executeProtocolV1(request); expect(spy).not.toHaveBeenCalled(); if (!result.ok) throw new Error(JSON.stringify(result.error)); expect(add).toHaveBeenCalledWith('W1', 's', 'o', 'vSENSE', 'wm', on); const repeat = await executeProtocolV1(request); if (!repeat.ok) throw new Error('native repetition failed'); expect(repeat.data).toEqual(result.data); expect(request).toEqual(before); }
    finally { spy.mockRestore(); add.mockRestore(); }
    const reference = await executeProtocolV1(text(on, false));
    if (!result.ok || !reference.ok) throw new Error(JSON.stringify({ result, reference: reference.ok ? 'ok' : reference.error }));
    const a = result.data.analyses[0], b = reference.data.analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS.length).toBeGreaterThan(8); expect(a.timeS.length).toBe(b.timeS.length);
    let timeError = 0; a.timeS.forEach((v, i) => { timeError = Math.max(timeError, Math.abs(v - b.timeS[i]!)); }); expect(timeError).toBeLessThanOrEqual(1e-15);
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort()); let max = 0;
      for (const key of Object.keys(a[field])) { const av = a[field][key]!, bv = b[field][key]!; expect(av.length).toBe(a.timeS.length); expect(av.length).toBe(bv.length); av.forEach((v, i) => { expect(Number.isFinite(v) && Number.isFinite(bv[i]!)).toBe(true); max = Math.max(max, Math.abs(v - bv[i]!)); }); }
      expect(max).toBeLessThanOrEqual(field === 'voltagesV' ? 1e-9 : 1e-12); console.info(`${field} vectors=${Object.keys(a[field]).length} max=${max}`);
    }
    console.info(`samples=${a.timeS.length} time max=${timeError} current keys=${Object.keys(a.currentsA).join(',')}`);
    for (const [t, s1, s2] of [[0.00005, false, true], [0.00015, true, true], [0.00025, true, false], [0.00035, true, false], [0.00045, false, false], [0.00055, false, true], [0.00065, false, true], [0.00075, false, true]] as const) {
      const i = a.timeS.findIndex(v => v >= t); expect(i).toBeGreaterThanOrEqual(0);
      for (const [name, state, current] of [['out1', s1, 'X1.Vsense'], ['out2', s2, 'X2.Vsense']] as const) { expect(a.voltagesV[name]![i]).toBeCloseTo(10000 / (1000 + (state ? 100 : 10000)), 6); expect(a.currentsA[current]![i]).toBeCloseTo(state ? 0.002 : 0, 10); }
    }
  });

  it('retains finite hysteresis during a slow control ramp', async () => {
    const d = doc(); Object.assign(d.circuit.components[1]!.params, { rise: 0.0002, fall: 0.0002 });
    const without = structuredClone(d); without.models[0]!.params.IH = 0;
    const withHysteresis = await executeProtocolV1(native(d)); const noHysteresis = await executeProtocolV1(native(without));
    if (!withHysteresis.ok || !noHysteresis.ok || withHysteresis.data.analyses[0]?.type !== 'tran' || noHysteresis.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
    const a = withHysteresis.data.analyses[0], b = noHysteresis.data.analyses[0];
    const crossing = (r: typeof a) => r.timeS[r.voltagesV.out1!.findIndex(v => v > 5)]!;
    expect(crossing(a)).toBeGreaterThan(crossing(b));
  });

  it('reverses controller current polarity without aliasing', async () => {
    const r = await executeProtocolV1(native(doc(false, true))); const reference = await executeProtocolV1(text(false, true));
    if (!r.ok || !reference.ok || r.data.analyses[0]?.type !== 'tran' || reference.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
    const a = r.data.analyses[0], b = reference.data.analyses[0];
    expect(a.timeS.length).toBe(b.timeS.length);
    a.timeS.forEach((v, i) => expect(Math.abs(v - b.timeS[i]!)).toBeLessThanOrEqual(1e-15));
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      for (const key of Object.keys(a[field])) { expect(a[field][key]!.length).toBe(b[field][key]!.length); a[field][key]!.forEach((v, i) => expect(Math.abs(v - b[field][key]![i]!)).toBeLessThanOrEqual(field === 'voltagesV' ? 1e-9 : 1e-12)); }
    }
    for (const [t, c1, c2] of [[0.00005, 0, -0.002], [0.00015, -0.002, -0.002], [0.00025, -0.002, 0], [0.00035, -0.002, 0], [0.00045, 0, 0], [0.00055, 0, -0.002], [0.00065, 0, -0.002], [0.00075, 0, -0.002]] as const) {
      const i = a.timeS.findIndex(v => v >= t); expect(i).toBeGreaterThanOrEqual(0);
      expect(a.currentsA['X1.Vsense']![i]).toBeCloseTo(c1, 10); expect(a.currentsA['X2.Vsense']![i]).toBeCloseTo(c2, 10);
      expect(a.voltagesV.out1![i]).toBeCloseTo(10000 / 11000, 6); expect(a.voltagesV.out2![i]).toBeCloseTo(10000 / 11000, 6);
    }
  });

  it.each([
    ['missing controller', (d: SpiceTsCircuitDocumentV1) => { delete d.subcircuits[0]!.components[2]!.params.controlSource; }, '/subcircuits/0/components/2/params/controlSource'],
    ['wrong controller', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.params.controlSource = 'Rc'; }, '/subcircuits/0/components/2/params/controlSource'],
    ['ambiguous controller', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ ...structuredClone(d.subcircuits[0]!.components[0]!), name: 'vsense' }); }, '/subcircuits/0/components/2/params/controlSource'],
    ['missing model', (d: SpiceTsCircuitDocumentV1) => { delete d.subcircuits[0]!.components[2]!.model; }, '/subcircuits/0/components/2/model'],
    ['wrong model', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.type = 'SW'; }, '/subcircuits/0/components/2/model'],
    ['bad switch ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.ports.pop(); }, '/subcircuits/0/components/2/ports'],
    ['bad name', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.name = 'W;bad'; }, '/subcircuits/0/components/2/name'],
    ['extra parameter', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.params.extra = 1; }, '/subcircuits/0/components/2/params/extra'],
    ['local model', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.models = [d.models[0]!]; }, '/subcircuits/0/models'],
    ['nested', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'X', id: 'XX', name: 'XX', subcircuit: 'CELL', ports: [], params: {} }); }, '/subcircuits/0/components/3/type'],
    ['bad timestep', (d: SpiceTsCircuitDocumentV1) => { Object.assign(d.analyses[0]!, { timestep: 0 }); }, '/analyses/0/timestep'],
    ['bad start', (d: SpiceTsCircuitDocumentV1) => { Object.assign(d.analyses[0]!, { startTime: 0.001 }); }, '/analyses/0/startTime'],
    ['nonfinite waveform', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.params.v2 = Infinity; }, '/circuit/components/1/params/v2'],
    ['malformed waveform', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.params.rise = 'invalid'; }, '/circuit/components/1/params/rise'],
  ] as const)('rejects %s at a field path', async (_label, mutate, suffix) => {
    const d = doc(); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document${suffix}` } } });
  });
});
