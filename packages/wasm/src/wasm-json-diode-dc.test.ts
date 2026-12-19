import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { expect, it, vi } from 'vitest';
import * as coreModule from '@spice-ts/core';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const component = (type: string, name: string, nets: string[], params: Record<string, number>, model?: string) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params, ...(model ? { model } : {}) });
const request: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'junction', type: 'D', params: { IS: 1e-14, N: 1, RS: 2 } }], subcircuits: [],
  circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { dc: 0 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('D', 'D1', ['out', '0'], {}, 'junction')] },
  analyses: [{ type: 'dc', source: 'V1', start: -1, stop: 1, step: 0.5 }],
} } };
const doc = (r: SimulationRequestV1) => { if (r.input.format !== 'spice-ts') throw new Error('native required'); return r.input.document; };
const fixture = (kind: 'voltage' | 'current') => {
  const r = structuredClone(request);
  if (kind === 'current') {
    const d = doc(r);
    d.circuit.components = [component('I', 'I1', ['0', 'in'], { dc: 0 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('R', 'R2', ['in', '0'], { resistance: 1000 }), component('D', 'D1', ['out', '0'], {}, 'junction')];
    d.analyses = [{ type: 'dc', source: 'I1', start: 0.001, stop: -0.001, step: -0.0005 }];
  }
  return r;
};

it.each([
  ['voltage', 'D1'], ['current', 'D1'], ['voltage', 'LED1'], ['current', 'LED1'],
] as const)('compares %s diode DC points for %s with text WASM and native core', async (kind, diodeName) => {
  const input = fixture(kind), d = doc(input);
  const diode = d.circuit.components.find(c => c.type === 'D')!;
  diode.name = diodeName;
  diode.id = diodeName;
  const snapshot = structuredClone(input);
  const analysis = d.analyses[0]!;
  if (analysis.type !== 'dc') throw new Error('Expected DC');
  const textSource = kind === 'voltage' ? 'V1 in 0 0\nR1 in out 1000\nD1 out 0 junction' : 'I1 0 in 0\nR1 in out 1000\nR2 in 0 1000\nD1 out 0 junction';
  const text = `${textSource}\n.model junction D(IS=1e-14 N=1 RS=2)\n.dc ${analysis.source} ${analysis.start} ${analysis.stop} ${analysis.step}`;
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(await engine.validate(input, { requestId: 'validate' })).toMatchObject({ ok: true });
    const native = await engine.simulate(input, { requestId: 'native' });
    const reference = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text } }, { requestId: 'text' });
    const core = await simulateProtocolV1(input);
    expect(native, JSON.stringify(native)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    expect(reference, JSON.stringify(reference)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!native.ok || !reference.ok) throw new Error('Expected successful simulation');
    const a = native.data.analyses[0], b = reference.data.analyses[0], c = core.analyses[0];
    if (a?.type !== 'dc' || b?.type !== 'dc' || c?.type !== 'dc') throw new Error('Expected DC results');
    expect(input).toEqual(snapshot);
    expect(a.axis.values).toEqual(b.axis.values); expect(a.axis.values).toEqual(c.axis.values);
    expect(a.axis.values).toHaveLength(5);
    const errors = { text: 0, core: 0 };
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(c[field]).sort());
      for (const [name, values] of Object.entries(a[field])) {
        expect(values).toHaveLength(a.axis.values.length);
        values.forEach((value, i) => {
          expect(Number.isFinite(value)).toBe(true);
          for (const [label, ref] of [['text', b], ['core', c]] as const) {
            const expected = ref[field][name]![i]!; const error = Math.abs(value - expected);
            expect(Number.isFinite(expected)).toBe(true);
            expect(error, `${label} ${field}.${name}[${i}] expected ${expected} actual ${value}`).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
            errors[label] = Math.max(errors[label], error);
          }
        });
      }
    }
    a.axis.values.forEach((value, i) => {
      const vin = a.voltagesV.in![i]!, out = a.voltagesV.out![i]!;
      if (kind === 'voltage') {
        expect(Math.abs(vin - value)).toBeLessThanOrEqual(1e-12);
        expect(Math.abs((vin - out) / 1000 + a.currentsA.V1![i]!)).toBeLessThanOrEqual(1e-12);
      } else expect(Math.abs(value - vin / 1000 - (vin - out) / 1000)).toBeLessThanOrEqual(1e-12);
    });
    expect(Math.min(...a.voltagesV.out!)).toBeLessThan(0);
    expect(Math.max(...a.voltagesV.out!)).toBeGreaterThan(0.4);
    console.log('diode DC parity', JSON.stringify({ kind, axis: a.axis.values, actual: { voltages: a.voltagesV, currents: a.currentsA }, expected: { text: b.voltagesV, core: c.voltagesV }, maxError: errors }));
  } finally { await engine.close(); }
});

it('uses native compilation and real WASM without netlist conversion or core solve', async () => {
  const compile = vi.spyOn(Circuit.prototype, 'compile');
  const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected conversion'); });
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected core solve'); });
  const protocol = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected protocol solve'); });
  try {
    expect(validateLinearOpWasmV1(request)).toMatchObject({ status: 'valid' });
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    expect((await simulateLinearOpWasmV1(request, bytes)).analyses[0]?.type).toBe('dc');
    expect(compile).toHaveBeenCalled(); expect(instantiate).toHaveBeenCalled();
    expect(conversion).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(protocol).not.toHaveBeenCalled();
  } finally { compile.mockRestore(); conversion.mockRestore(); instantiate.mockRestore(); fallback.mockRestore(); protocol.mockRestore(); }
});

it('rejects invalid native DC outputs without starting a worker', async () => {
  const input = { ...structuredClone(request), outputs: ['v(missing)'] };
  const baseline = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  const expected = await baseline.simulate({ ...input, options: { limits: { maxWallTimeMs: 10000 } } }, { requestId: 'invalid' });
  await baseline.close();
  expect(expected).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
  let starts = 0;
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm', workerFactory() { starts++; throw new Error('unexpected worker'); } });
  try {
    for (const method of ['validate', 'simulate', 'simulate'] as const) {
      const actual = await engine[method](input, { requestId: 'invalid' });
      expect(starts).toBe(0);
      if (actual.ok || expected.ok) throw new Error('expected errors');
      expect(actual.error).toEqual(expected.error);
    }
  } finally { await engine.close(); }
});

it.each(['model', 'limit'] as const)('preserves %s error precedence over a missing output', async kind => {
  const input = { ...structuredClone(request), outputs: ['v(missing)'] };
  if (kind === 'model') doc(input).models[0]!.type = 'NPN';
  else input.options = { limits: { maxComponents: 1 } };
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const actual = await engine.simulate(input, { requestId: 'precedence' });
    const baseline = await engine.simulate({ ...input, options: { ...input.options, limits: { ...input.options?.limits, maxWallTimeMs: 10000 } } }, { requestId: 'precedence' });
    if (actual.ok || baseline.ok) throw new Error('expected errors');
    expect(actual.error).toEqual(baseline.error);
    expect(actual.error.code).toBe(kind === 'limit' ? 'RESOURCE_LIMIT' : 'UNSUPPORTED_FEATURE');
  } finally { await engine.close(); }
});

it('preflights after a timed-out worker and still runs a valid request', async () => {
  let starts = 0;
  const terminations: number[] = [];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm', workerFactory(url) {
    const index = starts++;
    terminations[index] = 0;
    if (index === 0) return {
      postMessage() {}, onMessage: () => () => {}, onError: () => () => {},
      terminate() { terminations[index]!++; },
    };
    const worker = new Worker(url);
    return {
      postMessage: message => worker.postMessage(message),
      onMessage(listener) { const handler = (data: unknown) => listener({ data } as MessageEvent); worker.on('message', handler); return () => { worker.off('message', handler); }; },
      onError(listener) { const handler = (error: Error) => listener({ message: error.message } as ErrorEvent); worker.on('error', handler); return () => { worker.off('error', handler); }; },
      terminate() { terminations[index]!++; return worker.terminate(); },
    };
  } });
  try {
    const timed = { ...structuredClone(request), options: { limits: { maxWallTimeMs: 5 } } };
    expect(await engine.simulate(timed, { requestId: 'timeout' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxWallTimeMs' } } });
    const invalid = { ...structuredClone(request), outputs: ['v(missing)'] };
    const a = await engine.validate(invalid, { requestId: 'invalid' });
    const b = await engine.simulate(invalid, { requestId: 'invalid' });
    expect(a).toEqual(b);
    expect(a).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: '/outputs/0' } } });
    expect(starts).toBe(1);
    expect(terminations).toEqual([1]);
    expect(await engine.simulate(request, { requestId: 'valid' })).toMatchObject({ ok: true });
    expect(starts).toBe(2);
    expect(terminations).toEqual([1, 1]);
  } finally { await engine.close(); }
  expect(terminations).toEqual([1, 1]);
});

const edits: Array<(r: SimulationRequestV1) => void> = [
    r => { doc(r).models[0]!.type = 'NPN'; },
    r => { doc(r).models[0]!.params.IKF = 1; },
    r => { doc(r).circuit.components[2]!.params.AREA = 2; },
    r => { delete doc(r).circuit.components[2]!.model; },
    r => { doc(r).circuit.components[2]!.ports.pop(); },
    r => { Object.assign(doc(r).analyses[0]!, { source: 'missing' }); },
    r => { Object.assign(doc(r).analyses[0]!, { source: 'R1' }); },
    r => { Object.assign(doc(r).analyses[0]!, { step: 0 }); },
    r => { Object.assign(doc(r).analyses[0]!, { step: -1 }); },
    r => { Object.assign(doc(r).analyses[0]!, { stop: Infinity }); },
    r => { Object.assign(doc(r).analyses[0]!, { secondary: { source: 'V1', start: 0, stop: 1, step: 1 } }); },
    r => { Object.assign(doc(r).circuit.components[2]!, { temperature: 30 }); },
    r => { doc(r).circuit.components.push(component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })); },
];

it.each(edits.map((edit, index) => ({ edit, index })))('rejects malformed native DC case $index', async ({ edit }) => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = structuredClone(request); edit(input);
    for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
      const result = await execute(input, { requestId: 'negative' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { code: expect.stringMatching(/^(UNSUPPORTED_FEATURE|INVALID_REQUEST|INVALID_CIRCUIT)$/), phase: 'validation' } });
    }
  } finally { await engine.close(); }
});

it.each(['maxComponents', 'maxResultPoints', 'maxSourceBytes', 'maxSerializedResultBytes'] as const)('preserves native DC resource limit %s', async limit => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const result = await engine.simulate({ ...structuredClone(request), options: { limits: { [limit]: 1 } } }, { requestId: 'limit' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit } } });
  } finally { await engine.close(); }
});
