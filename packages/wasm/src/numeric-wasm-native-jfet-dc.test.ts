import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const spies = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, parseTitleless: (...args: Parameters<typeof core.parseTitleless>) => { spies.parse(); return core.parseTitleless(...args); } };
});

function fixture(polarity: 'NJF' | 'PJF' = 'NJF', reverse = false, current = false) {
  const sign = polarity === 'NJF' ? 1 : -1;
  const low = current ? -0.00001 : -1;
  const high = current ? 0.00001 : 1;
  const start = reverse ? high : low, stop = reverse ? low : high, step = (stop - start) / 8;
  const sweep = current ? 'I1' : 'VG';
  const params = { LEVEL: 1, VTO: -2, BETA: 0.001, LAMBDA: 0.02, IS: 1e-14, N: 1.1, RD: 10, RS: 5, CGS: 1e-12, CGD: 2e-12, PB: 1, FC: 0.5 };
  const doc: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params }], subcircuits: [],
    circuit: { nets: ['supply', 'drain', 'gate'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { dc: -sign } },
      { type: 'I', id: 'I1', name: 'I1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { dc: 0 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }], model: 'jm', params: {} },
    ] }, analyses: [{ type: 'dc', source: sweep, start, stop, step }],
  };
  const input: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: doc } };
  const text = `V1 supply 0 ${sign * 5}\nVG gate 0 ${-sign}\nI1 drain 0 0\nR1 supply drain 1000\nJ1 drain gate 0 JM\n.model JM ${polarity}(LEVEL=1 VTO=-2 BETA=0.001 LAMBDA=0.02 IS=1e-14 N=1.1 RD=10 RS=5 CGS=1e-12 CGD=2e-12 PB=1 FC=0.5)\n.dc ${sweep} ${start} ${stop} ${step}`;
  return { input, doc, text, start, stop };
}

describe('native JFET DC', () => {
  it.each([
    { polarity: 'NJF' as const, reverse: false, current: false },
    { polarity: 'NJF' as const, reverse: true, current: false },
    { polarity: 'PJF' as const, reverse: false, current: false },
    { polarity: 'PJF' as const, reverse: true, current: false },
    { polarity: 'NJF' as const, reverse: false, current: true },
  ])('matches core and WASM text for $polarity reverse=$reverse current=$current', async ({ polarity, reverse, current }) => {
    const { input, text, start, stop } = fixture(polarity, reverse, current);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      expect(await engine.validate(input, { requestId: 'native' })).toMatchObject({ ok: true });
      const result = await engine.simulate(input, { requestId: 'native' });
      const textResult = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text } }, { requestId: 'text' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || !textResult.ok) throw new Error(JSON.stringify({ result, textResult }));
      const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0], textDc = textResult.data.analyses[0];
      if (actual?.type !== 'dc' || core?.type !== 'dc' || textDc?.type !== 'dc') throw new Error('expected DC');
      expect(actual.axis.values).toHaveLength(9);
      expect(actual.axis.values[0]).toBe(start);
      expect(actual.axis.values.at(-1)).toBeCloseTo(stop, 12);
      for (const [label, reference] of [['core', core], ['text', textDc]] as const) {
        expect(actual.axis.name).toBe(reference.axis.name);
        expect(actual.axis.unit).toBe(reference.axis.unit);
        expect(actual.axis.values).toHaveLength(reference.axis.values.length);
        reference.axis.values.forEach((value, i) => { expect(actual.axis.values[i]).toBeCloseTo(value, 12); });
        const errors: number[] = [];
        for (const field of ['voltagesV', 'currentsA'] as const) {
          expect(Object.keys(actual[field]).length).toBeGreaterThan(0);
          expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(reference[field]).sort());
          for (const [key, values] of Object.entries(reference[field])) {
            expect(actual[field][key]).toHaveLength(values.length);
            values.forEach((value, i) => {
              const observed = actual[field][key]![i]!;
              expect(Number.isFinite(observed)).toBe(true);
              const error = Math.abs(observed - value) / Math.max(1e-12, Math.abs(value));
              errors.push(error);
              expect(error, `${label} ${field}.${key}[${i}]`).toBeLessThanOrEqual(0.01);
            });
          }
        }
        process.stdout.write(`JFET DC parity ${JSON.stringify({ polarity, reverse, current, reference: label, count: errors.length, max: Math.max(...errors), rms: Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length) })}\n`);
      }
    } finally { await engine.close(); }
  });

  it('executes WASM without parsing or serializing native input', async () => {
    const { input, text } = fixture();
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const originalInstantiate = WebAssembly.instantiate;
    let solves = 0;
    const instantiate = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (buffer: BufferSource) => {
      const result = await originalInstantiate(buffer);
      const exports = result.instance.exports;
      return { ...result, instance: { exports: { ...exports, solve_dc_f64: (...args: number[]) => { solves++; return (exports.solve_dc_f64 as (...args: number[]) => number)(...args); } } } };
    }) as unknown as typeof WebAssembly.instantiate);
    try {
      spies.parse.mockClear();
      expect(validateLinearOpWasmV1(input)).toMatchObject({ status: 'valid' });
      const result = await simulateLinearOpWasmV1(input, readFileSync(new URL('../native/dense-solver.wasm', import.meta.url)));
      expect(result.analyses[0]?.type).toBe('dc');
      expect(spies.parse).not.toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled();
      expect(instantiate).toHaveBeenCalled();
      expect(solves).toBeGreaterThan(0);
      validateLinearOpWasmV1({ apiVersion: '1', input: { format: 'spice', source: text } });
      expect(spies.parse).toHaveBeenCalled();
    } finally { conversion.mockRestore(); instantiate.mockRestore(); }
  });

  it.each([
    ['zero step', d => { Object.assign(d.analyses[0]!, { step: 0 }); }],
    ['nonfinite step', d => { Object.assign(d.analyses[0]!, { step: Infinity }); }],
    ['wrong direction', d => { Object.assign(d.analyses[0]!, { step: -0.25 }); }],
    ['absent source', d => { Object.assign(d.analyses[0]!, { source: 'missing' }); }],
    ['non-independent source', d => { Object.assign(d.analyses[0]!, { source: 'R1' }); }],
    ['unknown model', d => { d.circuit.components.at(-1)!.model = 'missing'; }],
    ['invalid model', d => { d.models[0]!.params.BETA = -1; }],
    ['unsupported model', d => { d.models[0]!.type = 'NPN'; }],
    ['missing port', d => { d.circuit.components.at(-1)!.ports.pop(); }],
    ['duplicate port', d => { d.circuit.components.at(-1)!.ports[1]!.name = 'drain'; }],
    ['extra transistor', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, name: 'J2', id: 'J2' }); }],
    ['nested sweep', d => { Object.assign(d.analyses[0]!, { secondary: { source: 'V1', start: 0, stop: 1, step: 1 } }); }],
    ['capacitor', d => { d.circuit.components.push({ type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-6 } }); }],
  ] as [string, (doc: SpiceTsCircuitDocumentV1) => void][])('rejects %s', async (_label, mutate) => {
    const { input, doc } = fixture(); mutate(doc);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const method of ['validate', 'simulate'] as const) {
        expect(await engine[method](input, { requestId: 'invalid' })).toMatchObject({ ok: false, error: { phase: 'validation' } });
      }
    } finally { await engine.close(); }
  });

  it('enforces resource caps', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const limits of [{ maxResultPoints: 2 }, { maxComponents: 2 }, { maxSourceBytes: 1 }]) {
        for (const method of ['validate', 'simulate'] as const) {
          expect(await engine[method]({ ...fixture().input, options: { limits } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', phase: 'validation' } });
        }
      }
    } finally { await engine.close(); }
  });
});
