import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as coreModule from '@spice-ts/core';
import { Circuit } from '@spice-ts/core';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, nets: string[], params: Record<string, string | number>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
const request = (): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { dc: 0 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('R', 'R2', ['out', '0'], { resistance: 1000 })] }, analyses: [{ type: 'dc', source: 'V1', start: 0, stop: 2, step: 1, measurements: [{ name: 'sample', kind: 'find', vector: 'v(out)', at: 1 }] }] } } });

it('evaluates a native DC FIND in WASM like core', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = request();
    const actual = await engine.simulate(input, { requestId: 'native-dc' });
    expect(actual, JSON.stringify(actual)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!actual.ok || actual.data.analyses[0]?.type !== 'dc') throw new Error('expected DC');
    const core = (await simulateProtocolV1(input)).analyses[0];
    if (core?.type !== 'dc') throw new Error('expected core DC');
    expect(actual.data.analyses[0].measurements?.[0]).toMatchObject({ name: 'sample', value: 0.5 });
    expect(core.measurements?.[0]).toEqual({ name: 'sample', value: 0.5 });
  } finally { await engine.close(); }
});

type Entry = { name: string; kind: string; vector?: string; at?: number; [key: string]: unknown };
const find = (name: string, vector: string, at: number): Entry => ({ name, kind: 'find', vector, at });
function configure(input: SimulationRequestV1, entries: Entry[], sweep: 'V1' | 'I1' = 'V1', descending = false) {
  if (input.input.format !== 'spice-ts') throw new Error('native input required');
  const doc = input.input.document;
  doc.circuit.components.push(component('I', 'I1', ['out', '0'], { dc: 0 }));
  const stop = sweep === 'V1' ? 2 : 0.002;
  Object.assign(doc.analyses[0]!, { source: sweep, start: descending ? stop : 0, stop: descending ? 0 : stop, step: (descending ? -1 : 1) * stop / 2, measurements: entries });
}

it.each([['V1', false], ['V1', true], ['I1', false], ['I1', true]] as const)('compares %s descending=%s with core, text and analytic results', async (sweep, descending) => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const scale = sweep === 'V1' ? 1 : 0.001;
    const entries = [find('on', 'v(out)', scale), find('off', 'v(out)', scale / 2), find('branch', 'i(V1)', 1.5 * scale)];
    const input = request(); configure(input, entries, sweep, descending);
    const before = JSON.stringify(input);
    const result = await engine.simulate(input, { requestId: 'native-parity' });
    const replay = await engine.simulate(input, { requestId: 'native-replay' });
    const core = (await simulateProtocolV1(input)).analyses[0];
    const end = 2 * scale;
    const source = `V1 in 0 0\nI1 out 0 0\nR1 in out 1k\nR2 out 0 1k\n.dc ${sweep} ${descending ? end : 0} ${descending ? 0 : end} ${descending ? -scale : scale}\n${entries.map(m => `.meas dc ${m.name} find ${m.vector} at=${m.at}`).join('\n')}`;
    const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text-parity' });
    if (!result.ok || !replay.ok || !text.ok || result.data.analyses[0]?.type !== 'dc' || text.data.analyses[0]?.type !== 'dc' || core?.type !== 'dc') throw new Error(JSON.stringify({ result, text }));
    expect(result.metadata.backend).toBe('spice-ts-wasm');
    expect(JSON.stringify(input)).toBe(before);
    expect(result.data).toEqual(replay.data);
    const actual = result.data.analyses[0].measurements!;
    const refs = [core.measurements!, text.data.analyses[0].measurements!];
    const expected = sweep === 'V1' ? [0.5, 0.25, -0.00075] : [-0.5, -0.25, -0.00075];
    let maxError = 0;
    for (const [i, m] of actual.entries()) {
      if (!('value' in m)) throw new Error(JSON.stringify(m));
      expect(Math.abs(m.value - expected[i]!)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected[i]!) * 1e-9));
      for (const reference of refs) {
        const r = reference[i]!;
        if (!('value' in r)) throw new Error(JSON.stringify(r));
        const error = Math.abs(m.value - r.value); maxError = Math.max(maxError, error);
        expect(error).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(r.value) * 1e-9));
      }
    }
    process.stdout.write(`DC parity ${JSON.stringify({ sweep, descending, expected, actual, maxError })}\n`);
  } finally { await engine.close(); }
});

it('matches core diagnostics and empty-list semantics', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const entries of [[], [find('missing', 'v(absent)', 1), find('outside', 'i(V1)', 3)]]) {
      const input = request(); configure(input, entries);
      const actual = await engine.simulate(input, { requestId: 'diagnostics' });
      const core = (await simulateProtocolV1(input)).analyses[0];
      if (!actual.ok || actual.data.analyses[0]?.type !== 'dc' || core?.type !== 'dc') throw new Error(JSON.stringify(actual));
      expect(actual.data.analyses[0].measurements).toEqual(core.measurements);
    }
  } finally { await engine.close(); }
});

it('rejects invalid and unsupported measurements and enforces limits', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const valid = find('x', 'v(out)', 1);
    const cases: [Entry[], string][] = [
      [[valid, { ...valid, name: 'X' }], 'INVALID_REQUEST'],
      ...[NaN, Infinity, -Infinity].map(at => [[{ ...valid, at }], 'INVALID_REQUEST'] as [Entry[], string]),
      [[{ ...valid, when: { vector: 'v(out)', value: 1 } }], 'INVALID_REQUEST'],
      [[{ name: 'x', kind: 'find', vector: 'v(out)' }], 'INVALID_REQUEST'],
      [[{ ...valid, extra: 1 }], 'INVALID_REQUEST'],
      [[{ ...valid, vector: 'v(out,0)' }], 'INVALID_REQUEST'],
      [[{ name: 'avg', kind: 'avg', vector: 'v(out)' }], 'UNSUPPORTED_FEATURE'],
      [Array.from({ length: 101 }, (_, i) => find(`m${i}`, 'v(out)', 1)), 'INVALID_REQUEST'],
    ];
    for (const [entries, code] of cases) {
      const input = request(); configure(input, entries);
      for (const action of [engine.validate.bind(engine), engine.simulate.bind(engine)]) expect(await action(input, { requestId: 'invalid' })).toMatchObject({ ok: false, error: { code } });
    }
    const hundred = request(); configure(hundred, Array.from({ length: 100 }, (_, i) => find(`m${i}`, 'v(out)', 1)));
    expect(await engine.simulate(hundred, { requestId: 'hundred' })).toMatchObject({ ok: true });
    const limited = request(); limited.options = { limits: { maxSerializedResultBytes: 1 } };
    expect(await engine.simulate(limited, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxSerializedResultBytes' } } });
    const pending = engine.simulate(request(), { requestId: 'cancel-dc-native' });
    expect(await engine.cancel('cancel-dc-native')).toMatchObject({ status: 'cancelling' });
    expect(await pending).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  } finally { await engine.close(); }
});

it('uses the native compiler and WASM without text or core simulation fallback', async () => {
  const compile = vi.spyOn(Circuit.prototype, 'compile');
  const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected text conversion'); });
  const parse = vi.spyOn(coreModule, 'parseTitleless').mockImplementation(() => { throw new Error('unexpected text parsing'); });
  const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected core simulation'); });
  const protocol = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected core protocol simulation'); });
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  try {
    const result = await simulateLinearOpWasmV1(request(), readFileSync(new URL('../native/dense-solver.wasm', import.meta.url)));
    expect(result.analyses[0]).toMatchObject({ type: 'dc', measurements: [{ name: 'sample', value: 0.5 }] });
    expect(compile).toHaveBeenCalled(); expect(instantiate).toHaveBeenCalled();
    expect(conversion).not.toHaveBeenCalled(); expect(parse).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(protocol).not.toHaveBeenCalled();
  } finally { compile.mockRestore(); conversion.mockRestore(); parse.mockRestore(); fallback.mockRestore(); protocol.mockRestore(); instantiate.mockRestore(); }
});
