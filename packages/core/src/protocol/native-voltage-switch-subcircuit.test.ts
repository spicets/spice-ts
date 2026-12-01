import { describe, expect, it, vi } from 'vitest';
import * as parser from '../parser/index.js';
import { simulateProtocolV1, validateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function doc(): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'SWM', type: 'SW', params: { RON: 100, ROFF: 10000, VT: 1, VH: 0 } }],
    subcircuits: [{ name: 'CELL', ports: ['s', 'o', 'cp', 'cn'], components: [
      { type: 'S', id: 'S1', name: 'S1', model: 'swm', ports: [{ name: 'p', net: 's' }, { name: 'n', net: 'o' }, { name: 'ctrlP', net: 'cp' }, { name: 'ctrlN', net: 'cn' }], params: {} },
    ] }], circuit: { nets: ['supply', 'out1', 'out2', 'control'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: 10 } },
      { type: 'V', id: 'VC', name: 'VC', ports: [{ name: 'p', net: 'control' }, { name: 'n', net: '0' }], params: { dc: 0 } },
      { type: 'V', id: 'V2', name: 'V2', ports: [{ name: 'p', net: 'control2' }, { name: 'n', net: '0' }], params: { dc: 2 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'out1' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
      { type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'out2' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
      { type: 'X', id: 'X1', name: 'X1', subcircuit: 'CELL', ports: ['supply', 'out1', 'control', '0'].map((net, i) => ({ name: String(i), net })), params: {} },
      { type: 'X', id: 'X2', name: 'X2', subcircuit: 'CELL', ports: ['supply', 'out2', 'control2', '0'].map((net, i) => ({ name: String(i), net })), params: {} },
    ] }, analyses: [{ type: 'op' }] };
}
const native = (document: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document } });

describe('native voltage-switch subcircuit', () => {
  it('validates and solves independent instances', async () => {
    const d = doc();
    await expect(validateProtocolV1(native(d))).resolves.toBeDefined();
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: true });
    const result = (await simulateProtocolV1(native(d))).analyses[0];
    if (result?.type !== 'op') throw new Error('expected OP');
    expect(result.voltagesV.out1).toBeLessThan(1);
    expect(result.voltagesV.out2).toBeGreaterThan(9);
  });
  it.each(['op', 'ascending', 'descending'] as const)('matches text for %s and preserves input', async mode => {
    const d = doc();
    const sweep = mode === 'ascending' ? '0 2 0.5' : '2 0 -0.5';
    if (mode !== 'op') d.analyses = [{ type: 'dc', source: 'VC', ...(mode === 'ascending' ? { start: 0, stop: 2, step: 0.5 } : { start: 2, stop: 0, step: -0.5 }) }];
    const before = structuredClone(d);
    const source = `V1 supply 0 10\nVC control 0 0\nV2 control2 0 2\nR1 out1 0 1000\nR2 out2 0 1000\n.subckt CELL s o cp cn\nS1 s o cp cn swm\n.ends CELL\nX1 supply out1 control 0 CELL\nX2 supply out2 control2 0 CELL\n.model SWM SW RON=100 ROFF=10000 VT=1 VH=0\n${mode === 'op' ? '.op' : `.dc VC ${sweep}`}`;
    const a = (await simulateProtocolV1(native(d))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source } })).analyses[0];
    expect(await simulateProtocolV1(native(d))).toEqual(await simulateProtocolV1(native(d)));
    expect(d).toEqual(before);
    if (!a || !b || (a.type !== 'op' && a.type !== 'dc') || a.type !== b.type) throw new Error('unexpected analysis');
    if (a.type === 'dc' && b.type === 'dc') expect(a.axis.values).toEqual(b.axis.values);
    let max = 0;
    for (const group of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[group]).sort()).toEqual(Object.keys(b[group]).sort());
      for (const key of Object.keys(b[group])) {
        const av = [a[group][key]].flat() as number[], bv = [b[group][key]].flat() as number[];
        expect(av.length).toBe(bv.length);
        bv.forEach((v, i) => { expect(Number.isFinite(av[i])).toBe(true); const err = Math.abs(av[i]! - v); max = Math.max(max, err); expect(err).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(v)); });
      }
    }
    console.info(`${mode} maximum absolute parity error=${max}`);
  });
  it('lowers local R, I and V without discarding parameters', async () => {
    const d = doc();
    d.subcircuits[0]!.components.push(
      { type: 'R', id: 'RL', name: 'RL', ports: [{ name: 'p', net: 'o' }, { name: 'n', net: '0' }], params: { resistance: 2000, M: 2 } },
      { type: 'I', id: 'IL', name: 'IL', ports: [{ name: 'p', net: 'o' }, { name: 'n', net: '0' }], params: { dc: 0.0001 } },
      { type: 'V', id: 'VL', name: 'VL', ports: [{ name: 'p', net: 'aux' }, { name: 'n', net: '0' }], params: { dc: 2 } },
    );
    const source = 'V1 supply 0 10\nVC control 0 0\nV2 control2 0 2\nR1 out1 0 1000\nR2 out2 0 1000\n.subckt CELL s o cp cn\nS1 s o cp cn swm\nRL o 0 2000 M=2\nIL o 0 0.0001\nVL aux 0 2\n.ends CELL\nX1 supply out1 control 0 CELL\nX2 supply out2 control2 0 CELL\n.model SWM SW RON=100 ROFF=10000 VT=1 VH=0\n.op';
    const a = (await simulateProtocolV1(native(d))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source } })).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
    for (const group of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[group]).sort()).toEqual(Object.keys(b[group]).sort());
      for (const key of Object.keys(b[group])) expect(Math.abs(a[group][key]! - b[group][key]!)).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(b[group][key]!));
    }
  });
  it('does not parse a top-level SPICE document on the native path', async () => {
    const parse = vi.spyOn(parser, 'parseTitlelessAsync');
    try { await simulateProtocolV1(native(doc())); expect(parse).not.toHaveBeenCalled(); }
    finally { parse.mockRestore(); }
  });
  it.each([false, true])('preserves initial state %s with floating controls', async on => {
    const d = doc();
    d.models[0]!.params.VH = 0.5;
    d.subcircuits[0]!.components[0]!.params.initiallyOn = on;
    d.circuit.components[1]!.params.dc = 1;
    d.circuit.components[2]!.params.dc = 1;
    d.circuit.components[5]!.ports[3]!.net = 'control2';
    const source = `V1 supply 0 10\nVC control 0 1\nV2 control2 0 1\nR1 out1 0 1000\nR2 out2 0 1000\n.subckt CELL s o cp cn\nS1 s o cp cn swm ${on ? 'ON' : 'OFF'}\n.ends CELL\nX1 supply out1 control control2 CELL\nX2 supply out2 control2 0 CELL\n.model SWM SW RON=100 ROFF=10000 VT=1 VH=0.5\n.op`;
    const a = (await simulateProtocolV1(native(d))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source } })).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
    for (const group of ['voltagesV', 'currentsA'] as const) for (const key of Object.keys(b[group])) expect(Math.abs(a[group][key]! - b[group][key]!)).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(b[group][key]!));
    expect(a.voltagesV.out2!).toBeCloseTo(on ? 10000 / 1100 : 10000 / 11000, 6);
  });
  it('accepts a DC-driven transient request', async () => {
    const d = doc();
    d.analyses = [{ type: 'tran', timestep: 1e-6, stopTime: 1e-3 }];
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: true });
  });
  it.each([
    ['missing model', (d: SpiceTsCircuitDocumentV1) => { delete d.subcircuits[0]!.components[0]!.model; }, '/input/document/subcircuits/0/components/0/model'],
    ['wrong model type', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.type = 'D'; }, '/input/document/subcircuits/0/components/0/model'],
    ['bad switch ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.ports.pop(); }, '/input/document/subcircuits/0/components/0/ports'],
    ['unknown switch parameter', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.params['bad/~'] = 1; }, '/input/document/subcircuits/0/components/0/params/bad~1~0'],
    ['unsafe name', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.name = 'S1;bad'; }, '/input/document/subcircuits/0/components/0/name'],
    ['local model', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.models = [d.models[0]!]; }, '/input/document/subcircuits/0/models'],
    ['local resistor unknown parameter', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'R', id: 'Rlocal', name: 'Rlocal', ports: [{ name: 'p', net: 'o' }, { name: 'n', net: '0' }], params: { resistance: 1000, bogus: 1 } }); }, '/input/document/subcircuits/0/components/1/params/bogus'],
    ['unsafe instance net', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[5]!.ports[0]!.net = 'supply;bad'; }, '/input/document/circuit/components/5/ports'],
    ['W body', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'W', id: 'W1', name: 'W1', ports: [], params: {} }); }, '/input/document/subcircuits/0/components/1/type'],
    ['K body', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'K', id: 'K1', name: 'K1', ports: [], params: {} }); }, '/input/document/subcircuits/0/components/1/type'],
    ['instance parameter', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[5]!.params.foo = 1; }, '/input/document/circuit/components/5/params/foo'],
    ['nested switch', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits.push({ name: 'OUTER', ports: ['p'], components: [{ type: 'X', id: 'X3', name: 'X3', subcircuit: 'CELL', ports: [], params: {} }] }); }, '/input/document/subcircuits/1/components/0/type'],
  ] as const)('rejects %s', async (_label, mutate, path) => {
    const d = doc(); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
  });
});
