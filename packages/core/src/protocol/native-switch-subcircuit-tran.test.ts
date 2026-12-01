import { describe, expect, it } from 'vitest';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function document(initiallyOn = false): SpiceTsCircuitDocumentV1 {
  const ports = (...nets: string[]) => nets.map((net, i) => ({ name: String(i), net }));
  return {
    format: 'spice-ts', schemaVersion: '1.0',
    models: [{ name: 'SWM', type: 'SW', params: { RON: 100, ROFF: 10000, VT: 1, VH: 0 } }],
    subcircuits: [{ name: 'CELL', ports: ['s', 'o', 'cp', 'cn'], components: [
      { type: 'S', id: 'S1', name: 'S1', model: 'swm', ports: [{ name: 'p', net: 's' }, { name: 'n', net: 'inner' }, { name: 'ctrlP', net: 'cp' }, { name: 'ctrlN', net: 'cn' }], params: { initiallyOn } },
      { type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'inner' }, { name: 'n', net: 'o' }], params: { resistance: 100 } },
    ] }],
    circuit: { nets: ['supply', 'out1', 'out2', 'control1', 'control2'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: 10 } },
      { type: 'V', id: 'VC1', name: 'VC1', ports: [{ name: 'p', net: 'control1' }, { name: 'n', net: '0' }], params: { waveform: 'pulse', v1: 0, v2: 2, delay: 0.0001, rise: 0.00001, fall: 0.00001, width: 0.0003, period: 0.001 } },
      { type: 'V', id: 'VC2', name: 'VC2', ports: [{ name: 'p', net: 'control2' }, { name: 'n', net: '0' }], params: { waveform: 'pulse', v1: 2, v2: 0, delay: 0.0002, rise: 0.00001, fall: 0.00001, width: 0.0003, period: 0.001 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'out1' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
      { type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'out2' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
      { type: 'X', id: 'X1', name: 'X1', subcircuit: 'CELL', ports: ports('supply', 'out1', 'control1', '0'), params: {} },
      { type: 'X', id: 'X2', name: 'X2', subcircuit: 'CELL', ports: ports('supply', 'out2', 'control2', '0'), params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }],
  };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

describe('native voltage-switch subcircuit transient', () => {
  it.each([false, true])('matches text and isolates instances, initiallyOn=%s', async initiallyOn => {
    const source = `V1 supply 0 10\nVC1 control1 0 PULSE(0 2 0.0001 0.00001 0.00001 0.0003 0.001)\nVC2 control2 0 PULSE(2 0 0.0002 0.00001 0.00001 0.0003 0.001)\nR1 out1 0 1000\nR2 out2 0 1000\n.subckt CELL s o cp cn\nS1 s inner cp cn swm ${initiallyOn ? 'ON' : 'OFF'}\nRI inner o 100\n.ends CELL\nX1 supply out1 control1 0 CELL\nX2 supply out2 control2 0 CELL\n.model SWM SW RON=100 ROFF=10000 VT=1 VH=0\n.tran 0.00001 0.001\n.end`;
    const a = await executeProtocolV1(native(document(initiallyOn)));
    const b = await executeProtocolV1({ apiVersion: '1', input: { format: 'spice', source } });
    if (!a.ok || !b.ok) throw new Error(JSON.stringify({ a: a.ok ? 'ok' : a.error, b: b.ok ? 'ok' : b.error }));
    const actual = a.data.analyses[0], expected = b.data.analyses[0];
    if (actual?.type !== 'tran' || expected?.type !== 'tran') throw new Error('transient required');
    expect(actual.timeS.length).toBeGreaterThan(1);
    expect(actual.timeS.length).toBe(expected.timeS.length);
    actual.timeS.forEach((time, i) => expect(Math.abs(time - expected.timeS[i]!)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected.timeS[i]!)));
    let max = 0, squares = 0, count = 0;
    expect(Object.keys(actual.voltagesV).sort()).toEqual(Object.keys(expected.voltagesV).sort());
    for (const key of Object.keys(expected.voltagesV)) {
      const av = actual.voltagesV[key]!, bv = expected.voltagesV[key]!;
      expect(av.length).toBe(actual.timeS.length);
      expect(av.length).toBe(bv.length);
      av.forEach((v, i) => {
        expect(Number.isFinite(v) && Number.isFinite(bv[i]!)).toBe(true);
        const error = Math.abs(v - bv[i]!);
        max = Math.max(max, error); squares += error * error; count++;
        expect(error).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(bv[i]!));
      });
    }
    console.info(`initiallyOn=${initiallyOn} samples=${actual.timeS.length} voltage max=${max} V rms=${Math.sqrt(squares / count)} V`);
    const at = (name: string, time: number) => actual.voltagesV[name]![actual.timeS.findIndex(t => t >= time)]!;
    expect(at('out1', 0.00005)).toBeLessThan(1);
    expect(at('out2', 0.00005)).toBeGreaterThan(8);
    expect(at('out1', 0.00015)).toBeGreaterThan(8);
    expect(at('out2', 0.00015)).toBeGreaterThan(8);
    expect(at('out1', 0.00025)).toBeGreaterThan(8);
    expect(at('out2', 0.00025)).toBeLessThan(1);
    expect(at('out1', 0.00045)).toBeLessThan(1);
    expect(at('out2', 0.00055)).toBeGreaterThan(8);
  });

  it.each([false, true])('preserves initial state in the hysteresis band: %s', async initiallyOn => {
    const d = document(initiallyOn);
    d.models[0]!.params.VH = 0.5;
    d.circuit.components[1]!.params = { dc: 1 };
    d.circuit.components[2]!.params = { dc: 1 };
    const result = await executeProtocolV1(native(d));
    if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
    const voltage = result.data.analyses[0].voltagesV.out1![0]!;
    expect(voltage).toBeCloseTo(initiallyOn ? 10000 / 1200 : 10000 / 11100, 6);
  });

  it.each([
    ['timestep', 0], ['timestep', Infinity], ['timestep', undefined], ['stopTime', 0], ['stopTime', NaN],
    ['startTime', -1], ['startTime', Infinity], ['startTime', 0.001], ['maxTimestep', 0], ['maxTimestep', Infinity], ['uic', false],
  ])('rejects malformed %s=%s with a field path', async (field, value) => {
    const d = document();
    Object.assign(d.analyses[0]!, { [field]: value });
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/analyses/0/${field}` } } });
  });

  it.each([
    ['duplicate definition ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.ports[1] = 'S'; }, '/input/document/subcircuits/0/ports'],
    ['invalid definition ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.ports[1] = 'bad;'; }, '/input/document/subcircuits/0/ports'],
    ['duplicate switch ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.ports[1]!.name = 'p'; }, '/input/document/subcircuits/0/components/0/ports'],
    ['missing global model', (d: SpiceTsCircuitDocumentV1) => { d.models = []; }, '/input/document/subcircuits/0/components/0/model'],
    ['local model', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.models = [d.models[0]!]; }, '/input/document/subcircuits/0/models'],
    ['nested X', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'X', id: 'X3', name: 'X3', subcircuit: 'CELL', ports: [], params: {} }); }, '/input/document/subcircuits/0/components/2/type'],
    ['W', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'W', id: 'W1', name: 'W1', ports: [], params: {} }); }, '/input/document/subcircuits/0/components/2/type'],
    ['body waveform', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'V', id: 'VL', name: 'VL', ports: [{ name: 'p', net: 'x' }, { name: 'n', net: '0' }], params: { waveform: 'pulse' } }); }, '/input/document/subcircuits/0/components/2/params/waveform'],
  ] as const)('rejects %s during transient', async (_label, mutate, path) => {
    const d = document(); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
  });
});
