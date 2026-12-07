import { afterAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as coreModule from '@spice-ts/core';
import { Circuit } from '@spice-ts/core';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateProtocolV1 } from '@spice-ts/core';

function document(): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'NM', type: 'NMOS', params: { LEVEL: 1, VTO: 1, KP: 0.001 } }], subcircuits: [],
    circuit: { nets: ['drain', 'gate'], components: [
      { type: 'V', id: 'VD', name: 'VD', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { dc: 2 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { dc: 2 } },
      { type: 'M', id: 'M1', name: 'M1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }, { name: 'bulk', net: '0' }], model: 'NM', params: { W: 1e-5, L: 1e-6 } },
    ] }, analyses: [{ type: 'op' }],
  };
}
const request = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
const errors = { voltagesV: { count: 0, max: 0 }, currentsA: { count: 0, max: 0 } };
function compare(field: 'voltagesV' | 'currentsA', actual: number, expected: number, label: string) {
  const error = Math.abs(actual - expected);
  errors[field].count++;
  errors[field].max = Math.max(errors[field].max, error);
  expect(Number.isFinite(actual), label).toBe(true);
  expect(error, label).toBeLessThanOrEqual((field === 'voltagesV' ? 1e-8 : 1e-10) + 1e-6 * Math.abs(expected));
}
afterAll(() => { process.stderr.write(`native MOS parity absolute errors ${JSON.stringify(errors)}\n`); });

describe('native MOS1 WASM', () => {
  it('simulates a native NMOS operating point', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(request(document()), { requestId: 'native-mos1' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || result.data.analyses[0]?.type !== 'op') throw new Error('expected OP');
      // ngspice-47, authored titleless deck from the saturation case below; .op print v(drain) v(gate) i(VD) i(VG).
      const op = result.data.analyses[0];
      for (const [actual, reference] of [[op.voltagesV.drain!, 2], [op.voltagesV.gate!, 2], [op.currentsA.VD!, -0.005], [op.currentsA.VG!, 0]]) {
        expect(Math.abs(actual! - reference!)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(reference!));
      }
    } finally { await engine.close(); }
  });

  it.each(['NMOS', 'PMOS'] as const)('matches text and core for %s with body bias', async polarity => {
    const doc = document();
    const sign = polarity === 'NMOS' ? 1 : -1;
    doc.models[0]!.type = polarity;
    doc.models[0]!.params = { LEVEL: 1, VTO: sign, KP: 0.001, GAMMA: 0.4, PHI: 0.6 };
    doc.circuit.components[0]!.params.dc = sign * 2;
    doc.circuit.components[1]!.params.dc = sign * 2;
    doc.circuit.nets.push('bulk');
    doc.circuit.components.push({ type: 'V', id: 'VB', name: 'VB', ports: [{ name: 'p', net: 'bulk' }, { name: 'n', net: '0' }], params: { dc: -sign * 0.5 } });
    doc.circuit.components[2]!.ports[3]!.net = 'bulk';
    const source = `VD drain 0 ${sign * 2}\nVG gate 0 ${sign * 2}\nVB bulk 0 ${-sign * 0.5}\nM1 drain gate 0 bulk NM W=1e-5 L=1e-6\n.model NM ${polarity}(LEVEL=1 VTO=${sign} KP=0.001 GAMMA=0.4 PHI=0.6)\n.op`;
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const input = request(doc);
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, value] of Object.entries(reference[field])) {
          compare(field, a[field][key]!, value, `${field}.${key}`);
        }
      }
    } finally { await engine.close(); }
  });

  it.each([['NMOS', 0, 2], ['NMOS', 2, 0.2], ['NMOS', 2, 2], ['PMOS', 0, -2], ['PMOS', -2, -0.2], ['PMOS', -2, -2]] as const)('compares %s gate %s drain %s against text and core', async (polarity, gate, drain) => {
    const doc = document();
    doc.models[0]!.type = polarity;
    doc.models[0]!.params.VTO = polarity === 'NMOS' ? 1 : -1;
    doc.circuit.components[0]!.params.dc = drain;
    doc.circuit.components[1]!.params.dc = gate;
    const source = `VD drain 0 ${drain}\nVG gate 0 ${gate}\nM1 drain gate 0 0 NM W=1e-5 L=1e-6\n.model NM ${polarity}(LEVEL=1 VTO=${doc.models[0]!.params.VTO} KP=0.001)\n.op`;
    const input = request(doc);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, value] of Object.entries(reference[field])) compare(field, a[field][key]!, value, `${field}.${key}`);
      }
    } finally { await engine.close(); }
  });

  it.each([{ RD: 10, RS: 20 }, { RSH: 10 }] as const)('matches series resistance model %j', async series => {
    const doc = document();
    Object.assign(doc.models[0]!.params, series);
    const source = `VD drain 0 2\nVG gate 0 2\nM1 drain gate 0 0 NM W=1e-5 L=1e-6\n.model NM NMOS(LEVEL=1 VTO=1 KP=0.001 ${Object.entries(series).map(([k, v]) => `${k}=${v}`).join(' ')})\n.op`;
    const input = request(doc);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, value] of Object.entries(reference[field])) compare(field, a[field][key]!, value, `${field}.${key}`);
      }
    } finally { await engine.close(); }
  });

  it('matches a complementary inverter DC transfer sweep', async () => {
    const doc = document();
    doc.models = [{ name: 'NM', type: 'NMOS', params: { LEVEL: 1, VTO: 1, KP: 0.001 } }, { name: 'PM', type: 'PMOS', params: { LEVEL: 1, VTO: -1, KP: 0.001 } }];
    doc.circuit.nets = ['vdd', 'out', 'gate'];
    doc.circuit.components = [
      { type: 'V', id: 'VD', name: 'VD', ports: [{ name: 'p', net: 'vdd' }, { name: 'n', net: '0' }], params: { dc: 5 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { dc: 0 } },
      { type: 'M', id: 'MN', name: 'MN', ports: [{ name: 'drain', net: 'out' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }, { name: 'bulk', net: '0' }], model: 'NM', params: { W: 1e-5, L: 1e-6 } },
      { type: 'M', id: 'MP', name: 'MP', ports: [{ name: 'drain', net: 'out' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'vdd' }, { name: 'bulk', net: 'vdd' }], model: 'PM', params: { W: 1e-5, L: 1e-6 } },
    ];
    doc.analyses = [{ type: 'dc', source: 'VG', start: 0, stop: 5, step: 0.5 }];
    const source = 'VD vdd 0 5\nVG gate 0 0\nMN out gate 0 0 NM W=1e-5 L=1e-6\nMP out gate vdd vdd PM W=1e-5 L=1e-6\n.model NM NMOS(LEVEL=1 VTO=1 KP=0.001)\n.model PM PMOS(LEVEL=1 VTO=-1 KP=0.001)\n.dc VG 0 5 0.5';
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const input = request(doc);
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'dc' || b?.type !== 'dc' || c?.type !== 'dc') throw new Error('expected DC');
      expect(a.axis.values).toHaveLength(11);
      for (const reference of [b, c]) expect(a.axis.values).toEqual(reference.axis.values);
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, values] of Object.entries(reference[field])) {
          expect(a[field][key]).toHaveLength(values.length);
          values.forEach((value, i) => compare(field, a[field][key]![i]!, value, `${field}.${key}[${i}]`));
        }
      }
    } finally { await engine.close(); }
  });

  it('uses the native compiler and WASM without text or JS solve fallback', async () => {
    const compile = vi.spyOn(Circuit.prototype, 'compile');
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const parse = vi.spyOn(coreModule, 'parseTitleless').mockImplementation(() => { throw new Error('unexpected parser'); });
    const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected JS solve'); });
    const protocol = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected JS protocol solve'); });
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    try {
      const doc = document(); doc.circuit.components[2]!.params.M = 1;
      const result = await simulateLinearOpWasmV1(request(doc), readFileSync(new URL('../native/dense-solver.wasm', import.meta.url)));
      expect(result.analyses[0]).toMatchObject({ type: 'op' });
      expect(compile).toHaveBeenCalled(); expect(instantiate).toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled(); expect(parse).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(protocol).not.toHaveBeenCalled();
    } finally { compile.mockRestore(); conversion.mockRestore(); parse.mockRestore(); fallback.mockRestore(); protocol.mockRestore(); instantiate.mockRestore(); }
  });

  it('rejects nonunit multiplicity rather than silently accepting it', async () => {
    const doc = document();
    doc.circuit.components[2]!.params.M = 2;
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(request(doc), { requestId: 'nonunit' });
      expect(result).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
    } finally { await engine.close(); }
  });

  it('rejects invalid requests with structured validation errors', async () => {
    const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void][] = [
      ['unknown model', d => { d.circuit.components[2]!.model = 'missing'; }],
      ['level', d => { d.models[0]!.params.LEVEL = 2; }],
      ['unknown parameter', d => { d.models[0]!.params.NOPE = 2; }],
      ['duplicate parameter', d => { d.models[0]!.params.kp = 2; }],
      ['nonfinite model', d => { d.models[0]!.params.KP = Infinity; }],
      ['nonfinite instance', d => { d.circuit.components[2]!.params.W = NaN; }],
      ['zero width', d => { d.circuit.components[2]!.params.W = 0; }],
      ['missing port', d => { d.circuit.components[2]!.ports.pop(); }],
      ['duplicate port', d => { d.circuit.components[2]!.ports[1]!.name = 'drain'; }],
      ['AC', d => { d.analyses = [{ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 2 }]; }],
    ];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const [label, mutate] of cases) {
        const doc = document(); mutate(doc);
        for (const method of ['validate', 'simulate'] as const) {
          const result = await engine[method](request(doc), { requestId: label });
          expect(result, `${label} ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { phase: 'validation' } });
        }
      }
      expect(await engine.simulate({ ...request(document()), options: { limits: { maxComponents: 1 } } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
    } finally { await engine.close(); }
  });
});
