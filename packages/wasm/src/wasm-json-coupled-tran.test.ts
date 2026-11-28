import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, number | string>) => ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
function document(k: number): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'primary', 'out'], components: [
    component('V', 'V1', 'in', '0', { waveform: 'pulse', v1: 0, v2: 1, delay: 0, rise: 0.0001, fall: 0.0001, width: 0.001, period: 0.002 }),
    component('R', 'Rs', 'in', 'primary', { resistance: 10 }),
    component('L', 'L1', 'primary', '0', { inductance: 0.01 }),
    component('L', 'L2', 'out', '0', { inductance: 0.04 }),
    component('R', 'R1', 'out', '0', { resistance: 100 }),
    { type: 'K', id: 'K1', name: 'K1', ports: [], params: { inductorA: 'l1', inductorB: 'l2', coupling: k } },
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.003, maxTimestep: 0.00001 }] };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

it('runs native coupled transient on WASM', async () => {
  const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const result = await wasm.simulate(native(document(0.8)), { requestId: 'native' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
  } finally { await wasm.close(); }
});

const deck = (k: number): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source: `V1 in 0 PULSE(0 1 0 0.0001 0.0001 0.001 0.002)\nRs in primary 10\nL1 primary 0 0.01\nL2 out 0 0.04\nR1 out 0 100\nK1 L1 L2 ${k}\n.tran 0.00001 0.003 0 0.00001\n.end` } });

it.each([0, 0.8, -0.8])('compares native WASM to text WASM and native core for k=%s', async k => {
  const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const doc = document(k); doc.circuit.components.reverse();
    const request = native(doc);
    expect(wasm.capabilities.numericWasm?.fallback).toBe('reject');
    const actual = await wasm.simulate(request, { requestId: 'native' });
    const text = await wasm.simulate(deck(k), { requestId: 'text' });
    const core = await simulateProtocolV1(request);
    if (!actual.ok || !text.ok) throw new Error(JSON.stringify({ actual, text }));
    expect(actual.metadata.backend).toBe('spice-ts-wasm');
    const a = actual.data.analyses[0], b = text.data.analyses[0], c = core.analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran' || c?.type !== 'tran') throw new Error('transient required');
    const vectors = [['voltagesV', 'primary'], ['voltagesV', 'out'], ['currentsA', 'L1'], ['currentsA', 'L2']] as const;
    for (const [label, reference] of [['text', b], ['core', c]] as const) {
      for (const [field, name] of vectors) {
        const values = a[field][name]!, expected = reference[field][name]!;
        expect(values).toHaveLength(a.timeS.length); expect(expected).toHaveLength(reference.timeS.length);
        const scale = Math.max(1e-12, ...expected.map(Math.abs));
        let max = 0, sum = 0, count = 0;
        for (let i = 0; i < a.timeS.length; i++) {
          const j = reference.timeS.findIndex(t => Math.abs(t - a.timeS[i]!) < 1e-13);
          if (j < 0) continue;
          const error = Math.abs(values[i]! - expected[j]!); max = Math.max(max, error); sum += error * error; count++;
        }
        expect(count).toBe(a.timeS.length);
        expect(count).toBe(reference.timeS.length);
        expect(count).toBeGreaterThan(10);
        process.stdout.write(`parity ${JSON.stringify({ k, label, name, count, max, rms: Math.sqrt(sum / count), scale, normalizedMax: max / scale })}\n`);
        expect(max / scale, `${label} ${name}`).toBeLessThanOrEqual(1e-6);
      }
    }
  } finally { await wasm.close(); }
});

it('rejects malformed transient couplings and indefinite systems without fallback', async () => {
  const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const cases: Array<[string, (d: SpiceTsCircuitDocumentV1) => void]> = [
      ['missing', d => { delete d.circuit.components[5]!.params.inductorA; }],
      ['unknown', d => { d.circuit.components[5]!.params.inductorA = 'L9'; }],
      ['non-inductor', d => { d.circuit.components[5]!.params.inductorA = 'R1'; }],
      ['self', d => { d.circuit.components[5]!.params.inductorA = 'L2'; }],
      ['nan', d => { d.circuit.components[5]!.params.coupling = NaN; }],
      ['infinite', d => { d.circuit.components[5]!.params.coupling = Infinity; }],
      ['out of range', d => { d.circuit.components[5]!.params.coupling = 1.01; }],
      ['negative out of range', d => { d.circuit.components[5]!.params.coupling = -1.01; }],
      ['ports', d => { d.circuit.components[5]!.ports = [{ name: 'p', net: 'in' }]; }],
      ['extra', d => { d.circuit.components[5]!.params.extra = 1; }],
      ['indefinite', d => {
        d.circuit.nets.push('third');
        d.circuit.components.push({ type: 'L', id: 'L3', name: 'L3', ports: [{ name: 'p', net: 'third' }, { name: 'n', net: '0' }], params: { inductance: 0.01 } });
        d.circuit.components.push({ type: 'K', id: 'K2', name: 'K2', ports: [], params: { inductorA: 'L1', inductorB: 'L3', coupling: 0.8 } });
        d.circuit.components.push({ type: 'K', id: 'K3', name: 'K3', ports: [], params: { inductorA: 'L2', inductorB: 'L3', coupling: -0.8 } });
      }],
    ];
    for (const [name, mutate] of cases) {
      const doc = document(0.8); mutate(doc);
      for (const execute of [wasm.validate.bind(wasm), wasm.simulate.bind(wasm)]) {
        const result = await execute(native(doc), { requestId: name });
        expect(result, name).toMatchObject({ ok: false, error: { retryable: false } });
        if (result.ok) throw new Error(name);
        expect(['INVALID_REQUEST', 'INVALID_CIRCUIT']).toContain(result.error.code);
      }
    }
  } finally { await wasm.close(); }
});

it('has no secondary response at zero K and reverses secondary polarity for opposite K', async () => {
  const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const results = await Promise.all([0, 0.8, -0.8].map(k => wasm.simulate(native(document(k)), { requestId: `k${k}` })));
    const analyses = results.map(result => {
      if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
      return result.data.analyses[0];
    });
    const [zero, positive, negative] = analyses;
    expect(positive!.timeS).toEqual(negative!.timeS);
    for (const [field, name] of [['voltagesV', 'out'], ['currentsA', 'L2']] as const) {
      expect(Math.max(...zero![field][name]!.map(Math.abs))).toBe(0);
      expect(Math.max(...positive![field][name]!.map(Math.abs))).toBeGreaterThan(1e-4);
      positive![field][name]!.forEach((value, i) => expect(Math.abs(value + negative![field][name]![i]!)).toBeLessThan(1e-12));
    }
  } finally { await wasm.close(); }
});

it.each<Record<string, number | string>>([{ dc: 1 }, { waveform: 'sin', offset: 0, amplitude: 1, frequency: 1000 }])('supports coupled transient source %s', async params => {
  const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const doc = document(0.8); doc.circuit.components[0]!.params = params;
    expect(await wasm.simulate(native(doc), { requestId: 'source' })).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
  } finally { await wasm.close(); }
});

it('rejects coupled transients with dependent sources or out-of-scope waveforms', async () => {
  const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const dependent = document(0.8);
    dependent.circuit.components.push({ type: 'G', name: 'G1', id: 'G1', ports: [{ name: 'outP', net: 'out' }, { name: 'outN', net: '0' }, { name: 'ctrlP', net: 'in' }, { name: 'ctrlN', net: '0' }], params: { gm: 1 } });
    const exp = document(0.8); exp.circuit.components[0]!.params = { waveform: 'exp', v1: 0, v2: 1, td1: 0.0001, tau1: 0.0002, td2: 0.002, tau2: 0.0002 };
    for (const doc of [dependent, exp]) for (const execute of [wasm.validate.bind(wasm), wasm.simulate.bind(wasm)]) {
      expect(await execute(native(doc), { requestId: 'unsupported' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE', retryable: false } });
    }
  } finally { await wasm.close(); }
});
