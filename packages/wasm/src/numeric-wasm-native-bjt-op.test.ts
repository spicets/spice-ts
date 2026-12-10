import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function document(polarity: 'NPN' | 'PNP' = 'NPN', grounded = false): SpiceTsCircuitDocumentV1 {
  const sign = polarity === 'NPN' ? 1 : -1;
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'QM', type: polarity, params: { IS: 1e-14, BF: 120 } }], subcircuits: [],
    circuit: { nets: ['supply', 'bias', 'collector', 'base', 'emitter'], components: [
      { type: 'V', id: 'VCC', name: 'VCC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VB', name: 'VB', ports: [{ name: 'p', net: 'bias' }, { name: 'n', net: '0' }], params: { dc: sign * 1.2 } },
      { type: 'I', id: 'IB', name: 'IB', ports: [{ name: 'p', net: 'base' }, { name: 'n', net: '0' }], params: { dc: sign * 1e-7 } },
      { type: 'R', id: 'RC', name: 'RC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'collector' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RB', name: 'RB', ports: [{ name: 'p', net: 'bias' }, { name: 'n', net: 'base' }], params: { resistance: 100000 } },
      ...(!grounded ? [{ type: 'R', id: 'RE', name: 'RE', ports: [{ name: 'p', net: 'emitter' }, { name: 'n', net: '0' }], params: { resistance: 100 } }] : []),
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'collector' }, { name: 'base', net: 'base' }, { name: 'emitter', net: grounded ? '0' : 'emitter' }], model: 'QM', params: {} },
    ] }, analyses: [{ type: 'op' }],
  };
}
const request = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

describe('native BJT WASM operating point', () => {
  it.each((['NPN', 'PNP'] as const).flatMap(polarity => [false, true].map(grounded => ({ polarity, grounded }))))('matches text and core for $polarity grounded=$grounded', async ({ polarity, grounded }) => {
    const sign = polarity === 'NPN' ? 1 : -1;
    const input = request(document(polarity, grounded));
    const source = `VCC supply 0 ${sign * 5}\nVB bias 0 ${sign * 1.2}\nIB base 0 ${sign * 1e-7}\nRC supply collector 1k\nRB bias base 100k\n${grounded ? '' : 'RE emitter 0 100\n'}Q1 collector base ${grounded ? '0' : 'emitter'} QM\n.model QM ${polarity}(IS=1e-14 BF=120)\n.op`;
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const a = await engine.simulate(input, { requestId: 'native' });
      expect(a, JSON.stringify(a)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!a.ok) throw new Error(JSON.stringify(a));
      const b = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!b.ok) throw new Error(JSON.stringify(b));
      const native = a.data.analyses[0], text = b.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0];
      if (native?.type !== 'op' || text?.type !== 'op' || core?.type !== 'op') throw new Error('expected OP');
      let max = 0;
      for (const reference of [text, core]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(native[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, expected] of Object.entries(reference[field])) {
          const actual = native[field][key]!;
          const error = Math.abs(actual - expected);
          max = Math.max(max, error / Math.max(1e-12, Math.abs(expected)));
          expect(error, `${field}.${key}`).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
        }
      }
      console.info('native BJT parity', JSON.stringify({ polarity, grounded, maxNormalizedError: max, actual: { collector: native.voltagesV.collector, VCC: native.currentsA.VCC }, expectedCore: { collector: core.voltagesV.collector, VCC: core.currentsA.VCC }, expectedText: { collector: text.voltagesV.collector, VCC: text.currentsA.VCC } }));
    } finally { await engine.close(); }
  });

  it('uses the real WASM solver and resolves model names case-insensitively', async () => {
    const doc = document();
    doc.circuit.components.at(-1)!.model = 'qm';
    doc.models[0]!.params = { is: 1e-14, bf: 120 };
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    const original = WebAssembly.instantiate;
    let solves = 0;
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (buffer: BufferSource) => {
      const result = await original(buffer);
      const exports = result.instance.exports;
      return { ...result, instance: { exports: { ...exports, solve_f64: (...args: number[]) => { solves++; return (exports.solve_f64 as (...args: number[]) => number)(...args); }, solve_dc_f64: (...args: number[]) => { solves++; return (exports.solve_dc_f64 as (...args: number[]) => number)(...args); } } } };
    }) as unknown as typeof WebAssembly.instantiate);
    try {
      const result = await simulateLinearOpWasmV1(request(doc), bytes);
      expect(result.analyses[0]?.type).toBe('op');
      expect(solves).toBeGreaterThan(0);
    } finally { spy.mockRestore(); }
  });

  it.each(['validate', 'simulate'] as const)('rejects an unused second model during %s', async method => {
    const doc = document();
    doc.models.push({ name: 'UNUSED', type: 'PNP', params: { IS: 1e-14, BF: 120 } });
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine[method](request(doc), { requestId: 'extra-model' })).toMatchObject({
        ok: false, error: { code: 'UNSUPPORTED_FEATURE', phase: 'validation', details: { feature: 'native-model' } },
      });
    } finally { await engine.close(); }
  });

  it('rejects invalid and unsupported native BJT requests with structured errors', async () => {
    const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void, string][] = [
      ['missing model', d => { d.models = []; }, 'INVALID_CIRCUIT'],
      ['duplicate model', d => { d.models.push({ ...d.models[0]!, name: 'qm' }); }, 'INVALID_CIRCUIT'],
      ['duplicate parameter', d => { d.models[0]!.params.is = 1e-14; }, 'INVALID_CIRCUIT'],
      ...(['IS', 'BF'] as const).flatMap(key => [0, -1, NaN, Infinity, '1'].map(value => [`invalid ${key} ${value}`, (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params[key] = value; }, 'INVALID_CIRCUIT'] as [string, (d: SpiceTsCircuitDocumentV1) => void, string])),
      ['extra model parameter', d => { d.models[0]!.params.VAF = 10; }, 'UNSUPPORTED_FEATURE'],
      ['extra instance parameter', d => { d.circuit.components.at(-1)!.params.AREA = 2; }, 'UNSUPPORTED_FEATURE'],
      ['extra instance field', d => { Object.assign(d.circuit.components.at(-1)!, { extra: 1 }); }, 'UNSUPPORTED_FEATURE'],
      ['extra model field', d => { Object.assign(d.models[0]!, { extra: 1 }); }, 'UNSUPPORTED_FEATURE'],
      ['missing port', d => { d.circuit.components.at(-1)!.ports.pop(); }, 'INVALID_CIRCUIT'],
      ['duplicate port', d => { d.circuit.components.at(-1)!.ports[1]!.name = 'collector'; }, 'INVALID_CIRCUIT'],
      ['unknown net', d => { d.circuit.components.at(-1)!.ports[0]!.net = 'missing'; }, 'INVALID_CIRCUIT'],
      ['mixed ports', d => { d.circuit.components.at(-1)!.ports[0]!.name = 'foo'; }, 'INVALID_CIRCUIT'],
      ['nonfinite source', d => { d.circuit.components[0]!.params.dc = Infinity; }, 'INVALID_CIRCUIT'],
      ['unsupported source', d => { d.circuit.components[0]!.params.waveform = 'sin'; }, 'UNSUPPORTED_FEATURE'],
      ['extra device', d => { d.circuit.components.push({ type: 'C', id: 'C1', name: 'C1', ports: [], params: { capacitance: 1e-6 } }); }, 'UNSUPPORTED_FEATURE'],
      ['second transistor', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, name: 'Q2', id: 'Q2' }); }, 'UNSUPPORTED_FEATURE'],
      ['tran UIC', d => { d.analyses = [{ type: 'tran', timestep: 1e-6, stopTime: 1e-3, uic: true }]; }, 'UNSUPPORTED_FEATURE'],
    ];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const [label, mutate, code] of cases) {
        const doc = document(); mutate(doc);
        for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
          const result = await execute(request(doc), { requestId: label });
          expect(result, label + JSON.stringify(result)).toMatchObject({ ok: false, error: { phase: 'validation' } });
          if (result.ok) throw new Error(label);
          expect([code, 'INVALID_REQUEST'], label).toContain(result.error.code);
        }
      }
    } finally { await engine.close(); }
  }, 30000);

  it('accepts zero-excitation native BJT AC', async () => {
    const doc = document();
    doc.analyses = [{ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 2 }];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        expect(await execute(request(doc), { requestId: 'zero-ac' })).toMatchObject({ ok: true });
      }
      const result = await engine.simulate(request(doc), { requestId: 'zero-ac' });
      if (!result.ok || result.data.analyses[0]?.type !== 'ac') throw new Error(JSON.stringify(result));
      expect(result.data.analyses[0].frequencyHz.length).toBeGreaterThan(0);
      expect(result.data.analyses[0].voltagePhasors.collector!.every(value => value.magnitude === 0)).toBe(true);
    } finally { await engine.close(); }
  });
});
