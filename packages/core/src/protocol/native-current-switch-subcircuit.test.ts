import { describe, expect, it, vi } from 'vitest';
import { Circuit } from '../circuit.js';
import * as parser from '../parser/index.js';
import { simulateProtocolV1, validateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

const ports = (...nets: string[]) => nets.map((net, i) => ({ name: i === 0 ? 'p' : 'n', net }));
function doc(): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'WM', type: 'CSW', params: { RON: 100, ROFF: 10000, IT: 0.001, IH: 0 } }],
    subcircuits: [{ name: 'CELL', ports: ['s', 'o', 'c'], components: [
      { type: 'V', id: 'Vsense', name: 'Vsense', ports: ports('c', 'sense'), params: { dc: 0 } },
      { type: 'R', id: 'Rc', name: 'Rc', ports: ports('sense', '0'), params: { resistance: 1000 } },
      { type: 'W', id: 'W1', name: 'W1', model: 'wm', ports: ports('s', 'o'), params: { controlSource: 'vsense', initiallyOn: false } },
    ] }], circuit: { nets: ['supply', 'out1', 'out2', 'control', 'control2'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: ports('supply', '0'), params: { dc: 10 } },
      { type: 'V', id: 'VC', name: 'VC', ports: ports('control', '0'), params: { dc: 0 } },
      { type: 'V', id: 'V2', name: 'V2', ports: ports('control2', '0'), params: { dc: 2 } },
      { type: 'R', id: 'R1', name: 'R1', ports: ports('out1', '0'), params: { resistance: 1000 } },
      { type: 'R', id: 'R2', name: 'R2', ports: ports('out2', '0'), params: { resistance: 1000 } },
      { type: 'X', id: 'X1', name: 'X1', subcircuit: 'CELL', ports: ports('supply', 'out1', 'control'), params: {} },
      { type: 'X', id: 'X2', name: 'X2', subcircuit: 'CELL', ports: ports('supply', 'out2', 'control2'), params: {} },
    ] }, analyses: [{ type: 'op' }] };
}
const native = (document: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document } });
const text = (mode: string, on: boolean) => `V1 supply 0 10\nVC control 0 0\nV2 control2 0 2\nR1 out1 0 1000\nR2 out2 0 1000\n.subckt CELL s o c\nVsense c sense 0\nRc sense 0 1000\nW1 s o vsense wm ${on ? 'ON' : 'OFF'}\n.ends CELL\nX1 supply out1 control CELL\nX2 supply out2 control2 CELL\n.model WM CSW RON=100 ROFF=10000 IT=0.001 IH=0\n${mode === 'op' ? '.op' : mode === 'ascending' ? '.dc VC 0 2 0.5' : '.dc VC 2 0 -0.5'}`;

describe('native current switch subcircuits', () => {
  it('validates and solves independent local controllers', async () => {
    const d = doc(); await validateProtocolV1(native(d));
    const result = await executeProtocolV1(native(d)); expect(result).toMatchObject({ ok: true });
    const a = (await simulateProtocolV1(native(d))).analyses[0];
    if (a?.type !== 'op') throw new Error('expected OP');
    expect(a.voltagesV.out1).toBeCloseTo(10 * 1000 / 11000, 7);
    expect(a.voltagesV.out2).toBeCloseTo(10 * 1000 / 1100, 7);
    expect(a.currentsA.V1).toBeCloseTo(-10 / 11000 - 10 / 1100, 10);
  });
  it.each(['op', 'ascending', 'descending'] as const)('matches every %s vector and preserves input', async mode => {
    const d = doc(); d.subcircuits[0]!.components[2]!.params.initiallyOn = true;
    if (mode !== 'op') d.analyses = [{ type: 'dc', source: 'VC', ...(mode === 'ascending' ? { start: 0, stop: 2, step: 0.5 } : { start: 2, stop: 0, step: -0.5 }) }];
    const before = structuredClone(d); const spy = vi.spyOn(parser, 'parseTitlelessAsync');
    const first = await simulateProtocolV1(native(d));
    expect(spy).not.toHaveBeenCalled(); spy.mockRestore();
    expect(await simulateProtocolV1(native(d))).toEqual(first); expect(d).toEqual(before);
    const a = first.analyses[0]; const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: text(mode, true) } })).analyses[0];
    if (!a || !b || (a.type !== 'op' && a.type !== 'dc') || a.type !== b.type) throw new Error('unexpected analyses');
    if (a.type === 'dc' && b.type === 'dc') {
      const axis = mode === 'ascending' ? [0, 0.5, 1, 1.5, 2] : [2, 1.5, 1, 0.5, 0];
      expect(a.axis.values).toEqual(axis);
      expect(a.axis.values).toEqual(b.axis.values);
      // IH=0: avoid specifying a state exactly at IT; compare both sides analytically.
      axis.forEach((control, i) => {
        if (control === 1) return;
        const resistance = control < 1 ? 10000 : 100;
        expect(a.voltagesV.out1![i]).toBeCloseTo(10 * 1000 / (1000 + resistance), 7);
        expect(a.voltagesV.out2![i]).toBeCloseTo(10 * 1000 / 1100, 7);
        expect(a.currentsA.V1![i]).toBeCloseTo(-10 / (1000 + resistance) - 10 / 1100, 10);
      });
    }
    for (const group of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[group]).sort()).toEqual(Object.keys(b[group]).sort()); let max = 0;
      for (const key of Object.keys(a[group])) {
        const av = [a[group][key]!].flat(), bv = [b[group][key]!].flat(); expect(av.length).toBe(bv.length);
        av.forEach((v, i) => { const error = Math.abs(v - bv[i]!); max = Math.max(max, error); expect(error).toBeLessThanOrEqual(group === 'voltagesV' ? 1e-9 : 1e-12); });
      }
      console.info(`${mode} ${group} vectors ${Object.keys(a[group]).length} max error ${max}`);
    }
  });
  it('respects reversed control current polarity', async () => {
    const d = doc(); d.subcircuits[0]!.components[0]!.ports = ports('sense', 'c');
    const a = (await simulateProtocolV1(native(d))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: text('op', false).replace('Vsense c sense 0', 'Vsense sense c 0') } })).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
    for (const group of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[group]).sort()).toEqual(Object.keys(b[group]).sort());
      for (const key of Object.keys(a[group])) expect(Math.abs(a[group][key]! - b[group][key]!)).toBeLessThanOrEqual(group === 'voltagesV' ? 1e-9 : 1e-12);
    }
    expect(a.voltagesV.out2).toBeCloseTo(10000 / 11000, 7);
  });
  it.each([false, true])('forwards initiallyOn=%s into subcircuit serialization', async on => {
    const d = doc(); d.subcircuits[0]!.components[2]!.params.initiallyOn = on;
    const add = vi.spyOn(Circuit.prototype, 'addCurrentSwitch');
    try { await simulateProtocolV1(native(d)); expect(add).toHaveBeenCalledWith('W1', 's', 'o', 'vsense', 'wm', on); }
    finally { add.mockRestore(); }
  });
  it.each([
    ['missing controller', (d: SpiceTsCircuitDocumentV1) => { delete d.subcircuits[0]!.components[2]!.params.controlSource; }, '/subcircuits/0/components/2/params/controlSource'],
    ['wrong controller', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.params.controlSource = 'Rc'; }, '/subcircuits/0/components/2/params/controlSource'],
    ['unknown controller', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.params.controlSource = 'Vmissing'; }, '/subcircuits/0/components/2/params/controlSource'],
    ['ambiguous controller', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ ...structuredClone(d.subcircuits[0]!.components[0]!), name: 'vsense' }); }, '/subcircuits/0/components/2/params/controlSource'],
    ['missing model', (d: SpiceTsCircuitDocumentV1) => { delete d.subcircuits[0]!.components[2]!.model; }, '/subcircuits/0/components/2/model'],
    ['wrong model', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.type = 'SW'; }, '/subcircuits/0/components/2/model'],
    ['bad switch ports', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.ports.pop(); }, '/subcircuits/0/components/2/ports'],
    ['bad name', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.name = 'W;bad'; }, '/subcircuits/0/components/2/name'],
    ['extra parameter', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[2]!.params.extra = 1; }, '/subcircuits/0/components/2/params/extra'],
    ['nonfinite resistor', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[1]!.params.resistance = Infinity; }, '/subcircuits/0/components/1/params/resistance'],
    ['local model', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.models = [d.models[0]!]; }, '/subcircuits/0/models'],
    ['nested', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'X', id: 'XX', name: 'XX', subcircuit: 'CELL', ports: [], params: {} }); }, '/subcircuits/0/components/3/type'],
    ['transfer function', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'tf', output: 'v(out1)', source: 'VC' }]; }, '/analyses/0/type'],
    ['ac', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'ac', variation: 'lin', points: 1, startFreq: 1, stopFreq: 1 }]; }, '/analyses/0/type'],
  ] as const)('rejects %s with a path', async (_label, mutate, suffix) => {
    const d = doc(); mutate(d); const result = await executeProtocolV1(native(d));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document${suffix}` } } });
  });
});
