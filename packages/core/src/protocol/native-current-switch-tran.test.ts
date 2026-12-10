import { describe, expect, it, vi } from 'vitest';
import * as parser from '../parser/index.js';
import { Circuit } from '../circuit.js';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function requests(initiallyOn = false): [SimulationRequestV1, SimulationRequestV1] {
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0',
    models: [{ name: 'WM', type: 'CSW', params: { RON: 100, ROFF: 10000, IT: 0.001, IH: 0.0002 } }], subcircuits: [],
    circuit: { nets: ['supply', 'out', 'ctrl'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: 10 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { capacitance: 1e-7 } },
      { type: 'V', id: 'Vc', name: 'Vc', ports: [{ name: 'p', net: '0' }, { name: 'n', net: 'ctrl' }], params: { waveform: 'pulse', v1: 0, v2: -2, delay: 0.0001, rise: 0.00001, fall: 0.00001, width: 0.0003, period: 0.001 } },
      { type: 'R', id: 'Rc', name: 'Rc', ports: [{ name: 'p', net: '0' }, { name: 'n', net: 'ctrl' }], params: { resistance: 1000 } },
      { type: 'W', id: 'W1', name: 'W1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], model: 'WM', params: { controlSource: 'Vc', initiallyOn } },
    ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.002 }],
  };
  return [
    { apiVersion: '1', input: { format: 'spice-ts', document } },
    { apiVersion: '1', input: { format: 'spice', source: `V1 supply 0 10\nR1 supply out 1000\nC1 out 0 1e-7\nVc 0 ctrl PULSE(0 -2 0.0001 0.00001 0.00001 0.0003 0.001)\nRc 0 ctrl 1000\nW1 out 0 Vc WM ${initiallyOn ? 'ON' : 'OFF'}\n.model WM CSW RON=100 ROFF=10000 IT=0.001 IH=0.0002\n.tran 0.00001 0.002\n.end` } },
  ];
}

describe('native current switch transient', () => {
  it.each([false, true])('matches all text vectors, initiallyOn=%s', async initiallyOn => {
    const [native, text] = requests(initiallyOn);
    const before = structuredClone(native);
    const parse = vi.spyOn(parser, 'parseTitlelessAsync');
    const add = vi.spyOn(Circuit.prototype, 'addCurrentSwitch');
    let actual;
    try {
      actual = (await simulateProtocolV1(native)).analyses[0];
      expect(parse).not.toHaveBeenCalled();
      expect(add).toHaveBeenCalledWith('W1', 'out', '0', 'Vc', 'WM', initiallyOn);
      expect((await simulateProtocolV1(native)).analyses[0]).toEqual(actual);
      expect(native).toEqual(before);
    } finally { parse.mockRestore(); add.mockRestore(); }
    const expected = (await simulateProtocolV1(text)).analyses[0];
    if (actual?.type !== 'tran' || expected?.type !== 'tran') throw new Error('transient required');
    expect(actual.timeS.length).toBeGreaterThan(1);
    for (const [values, reference] of [[actual.timeS, expected.timeS], ...(['voltagesV', 'currentsA'] as const).flatMap(field => {
      expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(expected[field]).sort());
      return Object.keys(actual[field]).map(name => [actual[field][name]!, expected[field][name]!] as const);
    })]) {
      expect(values.length).toBe(reference.length);
      values.forEach((value, i) => {
        expect(Number.isFinite(value) && Number.isFinite(reference[i]!)).toBe(true);
        expect(Math.abs(value - reference[i]!)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(reference[i]!));
      });
    }
    expect(Math.max(...actual.voltagesV.out!)).toBeGreaterThan(8);
    expect(Math.min(...actual.voltagesV.out!)).toBeLessThan(2);
  });

  it('retains hysteresis through a slow control ramp', async () => {
    const [native, text] = requests();
    if (native.input.format !== 'spice-ts' || text.input.format !== 'spice') throw new Error('request formats required');
    Object.assign(native.input.document.circuit.components[3]!.params, { rise: 0.0002, fall: 0.0002 });
    text.input.source = text.input.source.replace('0.0001 0.00001 0.00001 0.0003', '0.0001 0.0002 0.0002 0.0003');
    const withoutHysteresis = structuredClone(native);
    if (withoutHysteresis.input.format !== 'spice-ts') throw new Error('native required');
    withoutHysteresis.input.document.models[0]!.params.IH = 0;
    const a = (await simulateProtocolV1(native)).analyses[0];
    const b = (await simulateProtocolV1(text)).analyses[0];
    const c = (await simulateProtocolV1(withoutHysteresis)).analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran' || c?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS).toEqual(b.timeS);
    expect(a.voltagesV.out).toEqual(b.voltagesV.out);
    // Adaptive time grids differ when the switching threshold changes.
    const crossing = (result: typeof a) => result.timeS[result.voltagesV.out!.findIndex(v => v < 5)]!;
    expect(crossing(a)).toBeGreaterThan(crossing(c));
  });

  it.each([
    ['timestep', 0], ['timestep', Infinity], ['timestep', undefined], ['stopTime', 0], ['stopTime', NaN],
    ['startTime', -1], ['startTime', Infinity], ['startTime', 0.002], ['maxTimestep', 0], ['maxTimestep', Infinity], ['uic', false],
  ])('rejects malformed %s=%s with a field path', async (field, value) => {
    const [request] = requests();
    if (request.input.format !== 'spice-ts') throw new Error('native required');
    Object.assign(request.input.document.analyses[0]!, { [field]: value });
    expect(await executeProtocolV1(request)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/analyses/0/${field}` } } });
  });

  it.each(['missing control', 'unknown control', 'wrong control', 'missing model', 'unknown model', 'wrong model'])('rejects %s in transient', async kind => {
    const [request] = requests();
    if (request.input.format !== 'spice-ts') throw new Error('native required');
    const doc = request.input.document;
    const component = doc.circuit.components[5]!;
    if (kind === 'missing control') delete component.params.controlSource;
    if (kind === 'unknown control') component.params.controlSource = 'missing';
    if (kind === 'wrong control') component.params.controlSource = 'R1';
    if (kind === 'missing model') delete component.model;
    if (kind === 'unknown model') component.model = 'missing';
    if (kind === 'wrong model') doc.models[0]!.type = 'SW';
    const field = kind.includes('control') ? 'params/controlSource' : 'model';
    expect(await executeProtocolV1(request)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/circuit/components/5/${field}` } } });
  });
});
