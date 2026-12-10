import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import { NUMERIC_WASM_LIMITS } from './numeric-abi.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';

const spies = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, parseTitleless: (...args: Parameters<typeof core.parseTitleless>) => { spies.parse(); return core.parseTitleless(...args); } };
});

function document(): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: 'NJF', params: {} }], subcircuits: [],
    circuit: { nets: ['supply', 'drain', 'gate'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: 5 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { dc: -1 } },
      { type: 'I', id: 'I1', name: 'I1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { dc: 1e-5 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'op' }],
  };
}
const request = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

describe('native JFET WASM operating point', () => {
  it('simulates a native NJF operating point', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(request(document()), { requestId: 'native-jfet' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    } finally { await engine.close(); }
  });

  it.each(['NJF', 'PJF'] as const)('matches native core and WASM text for %s', async polarity => {
    const doc = document();
    const sign = polarity === 'NJF' ? 1 : -1;
    doc.models[0]!.type = polarity;
    doc.models[0]!.params = { LEVEL: 1, VTO: -2, BETA: 0.001, LAMBDA: 0.02, IS: 1e-14, N: 1.1, RD: 10, RS: 5, CGS: 1e-12, CGD: 2e-12, PB: 1, FC: 0.5 };
    doc.circuit.components[0]!.params.dc = sign * 5;
    doc.circuit.components[1]!.params.dc = -sign;
    doc.circuit.components[2]!.params.dc = sign * 1e-5;
    const source = `V1 supply 0 ${sign * 5}\nVG gate 0 ${-sign}\nI1 drain 0 ${sign * 1e-5}\nR1 supply drain 1000\nJ1 drain gate 0 JM\n.model JM ${polarity}(LEVEL=1 VTO=-2 BETA=0.001 LAMBDA=0.02 IS=1e-14 N=1.1 RD=10 RS=5 CGS=1e-12 CGD=2e-12 PB=1 FC=0.5)\n.op`;
    const input = request(doc);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const a = await engine.simulate(input, { requestId: 'native' });
      const b = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      expect(a, JSON.stringify(a)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!a.ok || !b.ok) throw new Error(JSON.stringify({ a, b }));
      const native = a.data.analyses[0], text = b.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0];
      if (native?.type !== 'op' || text?.type !== 'op' || core?.type !== 'op') throw new Error('expected OP');
      for (const [label, reference] of [['text', text], ['core', core]] as const) {
        const errors: number[] = [];
        for (const field of ['voltagesV', 'currentsA'] as const) {
          expect(Object.keys(native[field]).length).toBeGreaterThan(0);
          expect(Object.keys(native[field]).sort()).toEqual(Object.keys(reference[field]).sort());
          for (const [key, expected] of Object.entries(reference[field])) {
            const actual = native[field][key]!;
            expect(Number.isFinite(actual)).toBe(true);
            const error = Math.abs(actual - expected) / Math.max(1e-12, Math.abs(expected));
            errors.push(error);
            expect(error, `${label} ${field}.${key}`).toBeLessThanOrEqual(0.01);
          }
        }
        console.info('JFET parity', JSON.stringify({ polarity, reference: label, count: errors.length, max: Math.max(...errors), rms: Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length) }));
      }
    } finally { await engine.close(); }
  });

  it('accepts positional ports, case-insensitive model and default parameters', async () => {
    const doc = document();
    doc.circuit.components.at(-1)!.model = 'jm';
    doc.circuit.components.at(-1)!.ports.forEach((port, i) => { port.name = String(i); });
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try { expect(await engine.simulate(request(doc), { requestId: 'positional' })).toMatchObject({ ok: true }); }
    finally { await engine.close(); }
  });

  it('executes the fixed-memory numeric WASM solver', async () => {
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    const original = WebAssembly.instantiate;
    let solves = 0;
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (buffer: BufferSource) => {
      const result = await original(buffer);
      const exports = result.instance.exports;
      const memory = exports.memory as WebAssembly.Memory;
      expect(memory.buffer.byteLength).toBe(NUMERIC_WASM_LIMITS.memoryPages * 65536);
      expect(() => memory.grow(1)).toThrow();
      return { ...result, instance: { exports: { ...exports, solve_f64: (...args: number[]) => { solves++; return (exports.solve_f64 as (...args: number[]) => number)(...args); }, solve_dc_f64: (...args: number[]) => { solves++; return (exports.solve_dc_f64 as (...args: number[]) => number)(...args); } } } };
    }) as unknown as typeof WebAssembly.instantiate);
    try {
      spies.parse.mockClear();
      const result = await simulateLinearOpWasmV1(request(document()), bytes);
      expect(result.analyses[0]?.type).toBe('op');
      expect(solves).toBeGreaterThan(0);
      expect(spies.parse).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  it('enforces native resource limits on the public path', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const input = { ...request(document()), options: { limits: { maxComponents: 1 } } };
      for (const method of ['validate', 'simulate'] as const) {
        expect(await engine[method](input, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxComponents' } } });
      }
    } finally { await engine.close(); }
  });

  it('accepts a supported level-1 JFET AC analysis', async () => {
    const doc = document();
    doc.analyses = [{ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 2 }];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(request(doc), { requestId: 'ac' })).toMatchObject({ ok: true });
      const result = await engine.simulate(request(doc), { requestId: 'ac' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, data: { analyses: [{ type: 'ac' }] } });
    } finally { await engine.close(); }
  });

  it('accepts a supported DC-driven level-1 JFET transient', async () => {
    const doc = document();
    doc.analyses = [{ type: 'tran', timestep: 1e-6, stopTime: 1e-3 }];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(request(doc), { requestId: 'tran' })).toMatchObject({ ok: true });
      expect(await engine.simulate(request(doc), { requestId: 'tran' })).toMatchObject({ ok: true, data: { analyses: [{ type: 'tran' }] } });
    } finally { await engine.close(); }
  });

  it('validates and simulates a native JFET transient with Euler integration', async () => {
    const doc = document();
    doc.analyses = [{ type: 'tran', timestep: 1e-6, stopTime: 1e-4 }];
    const input = { ...request(doc), options: { integrationMethod: 'euler' as const } };
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(input, { requestId: 'euler' })).toMatchObject({ ok: true });
      expect(await engine.simulate(input, { requestId: 'euler' })).toMatchObject({ ok: true, data: { analyses: [{ type: 'tran' }] } });
    } finally { await engine.close(); }
  });

  it('rejects invalid and unsupported requests during validation and simulation', async () => {
    const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void][] = [
      ['unknown model', d => { d.circuit.components.at(-1)!.model = 'missing'; }],
      ['missing model', d => { d.models = []; }],
      ['extra model', d => { d.models.push({ ...d.models[0]!, name: 'other' }); }],
      ['unsupported model', d => { d.models[0]!.type = 'NPN'; }],
      ['level 2', d => { d.models[0]!.params.LEVEL = 2; }],
      ['unknown parameter', d => { d.models[0]!.params.foo = 1; }],
      ['duplicate parameter', d => { d.models[0]!.params = { BETA: 1, beta: 1 }; }],
      ...(['BETA', 'RD', 'RS', 'CGS', 'CGD', 'IS', 'N', 'PB', 'FC'] as const).map(key => [`invalid ${key}`, (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params[key] = -1; }] as [string, (doc: SpiceTsCircuitDocumentV1) => void]),
      ['invalid FC upper bound', d => { d.models[0]!.params.FC = 1; }],
      ...[NaN, Infinity, '1'].map(value => [`bad parameter ${value}`, (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.BETA = value; }] as [string, (doc: SpiceTsCircuitDocumentV1) => void]),
      ['instance area', d => { d.circuit.components.at(-1)!.params.AREA = 2; }],
      ['missing port', d => { d.circuit.components.at(-1)!.ports.pop(); }],
      ['duplicate port', d => { d.circuit.components.at(-1)!.ports[1]!.name = 'drain'; }],
      ['mixed ports', d => { d.circuit.components.at(-1)!.ports[0]!.name = '0'; }],
      ['unknown port net', d => { d.circuit.components.at(-1)!.ports[0]!.net = 'missing'; }],
      ['extra JFET', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, name: 'J2', id: 'J2' }); }],
    ];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const [label, mutate] of cases) {
        const doc = document(); mutate(doc);
        for (const method of ['validate', 'simulate'] as const) {
          const result = await engine[method](request(doc), { requestId: label });
          expect(result, label + JSON.stringify(result)).toMatchObject({ ok: false, error: { phase: 'validation' } });
        }
      }
    } finally { await engine.close(); }
  }, 30000);
});
