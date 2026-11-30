import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as coreModule from '@spice-ts/core';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const request: SimulationRequestV1 = {
  apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'DM', type: 'D', params: { IS: 1e-14, N: 1 } }], subcircuits: [],
    circuit: { nets: ['in', 'out'], components: [
      { type: 'V', name: 'V1', id: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { dc: 5 } },
      { type: 'R', name: 'R1', id: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
      { type: 'D', name: 'D1', id: 'D1', ports: [{ name: 'anode', net: 'out' }, { name: 'cathode', net: '0' }], params: {}, model: 'DM' },
    ] }, analyses: [{ type: 'op' }],
  } },
};
const baseSource = 'V1 in 0 5\nR1 in out 1k\nD1 out 0 DM\n.model DM D(IS=1e-14 N=1)\n.op';
const doc = (input: SimulationRequestV1) => {
  if (input.input.format !== 'spice-ts') throw new Error('Expected native');
  return input.input.document;
};
const fixtures = [
  { name: 'forward', edit: (_r: SimulationRequestV1) => {}, source: baseSource },
  { name: 'reverse', edit: (r: SimulationRequestV1) => { doc(r).circuit.components[0]!.params.dc = -5; }, source: baseSource.replace('V1 in 0 5', 'V1 in 0 -5') },
  { name: 'series resistance', edit: (r: SimulationRequestV1) => { doc(r).models[0]!.params.N = 1.5; doc(r).models[0]!.params.RS = 10; }, source: baseSource.replace('N=1)', 'N=1.5 RS=10)') },
  { name: 'two-diode rectifier', edit: (r: SimulationRequestV1) => {
    const d = doc(r); d.circuit.nets.push('mid'); d.circuit.components[2]!.ports[1]!.net = 'mid';
    d.circuit.components.push({ type: 'D', name: 'D2', id: 'D2', ports: [{ name: 'anode', net: 'mid' }, { name: 'cathode', net: '0' }], params: {}, model: 'DM' });
  }, source: baseSource.replace('D1 out 0 DM', 'D1 out mid DM\nD2 mid 0 DM') },
];

describe('native diode WASM operating point', () => {
  it.each(fixtures)('validates and matches core and text WASM: $name', async ({ name, edit, source }) => {
    const input = structuredClone(request); edit(input);
    input.outputs = ['V(out)', 'I(V1)'];
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await wasm.validate(input, { requestId: name })).toMatchObject({ ok: true });
      const actual = await wasm.simulate(input, { requestId: name });
      const text = await wasm.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      const core = await simulateProtocolV1(input);
      if (!actual.ok || !text.ok) throw new Error(JSON.stringify({ actual, text }));
      expect(actual.metadata.backend).toBe('spice-ts-wasm');
      const a = actual.data.analyses[0], b = text.data.analyses[0], c = core.analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('Expected operating point');
      expect(Object.keys(a.voltagesV)).toEqual(['out']);
      expect(Object.keys(a.currentsA)).toEqual(['V1']);
      for (const [field, key] of [['voltagesV', 'out'], ['currentsA', 'V1']] as const) {
        expect(Number.isFinite(a[field][key])).toBe(true);
        for (const reference of [b, c]) expect(Math.abs(a[field][key]! - reference[field][key]!)).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(reference[field][key]!)));
        console.log(`${name} ${field}.${key} native=${a[field][key]} text=${b[field][key]} core=${c[field][key]}`);
      }
      if (name !== 'reverse') expect(Math.abs(a.currentsA.V1!)).toBeGreaterThan(1e-6);
    } finally { await wasm.close(); }
  });

  it('compiles native Circuit and instantiates WASM without serializing', async () => {
    const compile = vi.spyOn(Circuit.prototype, 'compile');
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected core simulation'); });
    const protocolFallback = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected protocol simulation'); });
    try {
      expect(validateLinearOpWasmV1(request)).toMatchObject({ status: 'valid' });
      const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
      const result = await simulateLinearOpWasmV1(request, bytes);
      expect(result.analyses[0]?.type).toBe('op');
      expect(compile).toHaveBeenCalled();
      expect(instantiate).toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled();
      expect(fallback).not.toHaveBeenCalled();
      expect(protocolFallback).not.toHaveBeenCalled();
    } finally { compile.mockRestore(); conversion.mockRestore(); instantiate.mockRestore(); fallback.mockRestore(); protocolFallback.mockRestore(); }
  });

  it('normalizes model and parameter spelling without mutating the request', async () => {
    const input = structuredClone(request);
    doc(input).models[0]!.params = { is: 1e-14, n: 1 };
    doc(input).circuit.components[2]!.model = 'dm';
    const before = structuredClone(input);
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    const a = (await simulateLinearOpWasmV1(input, bytes)).analyses[0];
    const b = (await simulateLinearOpWasmV1(request, bytes)).analyses[0];
    expect(a).toEqual(b);
    expect(input).toEqual(before);
  });

  it.each([
    ['missing model', (r: SimulationRequestV1) => { delete doc(r).circuit.components[2]!.model; }],
    ['unknown model', (r: SimulationRequestV1) => { doc(r).circuit.components[2]!.model = 'missing'; }],
    ['invalid parameter', (r: SimulationRequestV1) => { doc(r).models[0]!.params.N = 0; }],
    ['non-finite parameter', (r: SimulationRequestV1) => { doc(r).models[0]!.params.RS = Infinity; }],
    ['unsupported parameter', (r: SimulationRequestV1) => { doc(r).models[0]!.params.IKF = 1; }],
    ['malformed ports', (r: SimulationRequestV1) => { doc(r).circuit.components[2]!.ports.pop(); }],
    ['instance geometry', (r: SimulationRequestV1) => { doc(r).circuit.components[2]!.params.AREA = 2; }],
    ['instance temperature', (r: SimulationRequestV1) => { doc(r).circuit.components[2]!.params.TEMP = 30; }],
    ['other model', (r: SimulationRequestV1) => { doc(r).models[0]!.type = 'NPN'; }],
    ['DC', (r: SimulationRequestV1) => { doc(r).analyses = [{ type: 'dc', source: 'V1', start: 0, stop: 1, step: 0.1 }]; }],
  ])('rejects %s with structured errors', async (_name, edit) => {
    const input = structuredClone(request); edit(input);
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const run of [wasm.validate.bind(wasm), wasm.simulate.bind(wasm)]) {
        const response = await run(input, { requestId: 'invalid' });
        expect(response.ok).toBe(false);
        if (response.ok) throw new Error('Expected error');
        expect(['INVALID_CIRCUIT', 'INVALID_REQUEST', 'UNSUPPORTED_FEATURE']).toContain(response.error.code);
      }
    } finally { await wasm.close(); }
  });

  it('accepts a native diode transient', async () => {
    const input = structuredClone(request);
    doc(input).analyses = [{ type: 'tran', timestep: 0.1, stopTime: 1 }];
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await wasm.validate(input, { requestId: 'tran' })).toMatchObject({ ok: true });
      expect(await wasm.simulate(input, { requestId: 'tran' })).toMatchObject({ ok: true, data: { analyses: [{ type: 'tran' }] } });
    } finally { await wasm.close(); }
  });

  it('accepts a native diode AC analysis', async () => {
    const input = structuredClone(request);
    doc(input).analyses = [{ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 10 }];
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await wasm.validate(input, { requestId: 'ac' })).toMatchObject({ ok: true });
      const result = await wasm.simulate(input, { requestId: 'ac' });
      expect(result).toMatchObject({ ok: true, data: { analyses: [{ type: 'ac' }] } });
    } finally { await wasm.close(); }
  });

  it('retains input and output resource limits', async () => {
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const limit of ['maxSourceBytes', 'maxComponents', 'maxSerializedResultBytes'] as const) {
        const input = { ...request, outputs: ['V(out)'], options: { limits: { [limit]: 1 } } };
        expect(await wasm.simulate(input, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit } } });
      }
    } finally { await wasm.close(); }
  });
});
