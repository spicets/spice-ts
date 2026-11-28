import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { AcResultV1, SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function document(k: number): SpiceTsCircuitDocumentV1 {
  const component = (type: string, name: string, p: string, n: string, params: Record<string, number | string>) => ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
  return { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'primary', 'out'], components: [
    component('V', 'V1', 'in', '0', { waveform: 'ac', dc: 0, magnitude: 1 }),
    component('R', 'Rs', 'in', 'primary', { resistance: 10 }),
    component('L', 'L1', 'primary', '0', { inductance: 0.01 }),
    component('L', 'L2', 'out', '0', { inductance: 0.04 }),
    component('R', 'R1', 'out', '0', { resistance: 100 }),
    { type: 'K', id: 'K1', name: 'K1', ports: [], params: { inductorA: 'l1', inductorB: 'l2', coupling: k } },
  ] }, analyses: [{ type: 'ac', variation: 'lin', points: 5, startFreq: 100, stopFreq: 500 }] };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
const text = (k: number): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source: `V1 in 0 dc 0 ac 1\nRs in primary 10\nL1 primary 0 0.01\nL2 out 0 0.04\nR1 out 0 100\nK1 L1 L2 ${k}\n.ac lin 5 100 500\n.end` } });
type Complex = { re: number; im: number };
const mul = (a: Complex, b: Complex): Complex => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
const div = (a: Complex, b: Complex): Complex => ({ re: (a.re * b.re + a.im * b.im) / (b.re ** 2 + b.im ** 2), im: (a.im * b.re - a.re * b.im) / (b.re ** 2 + b.im ** 2) });
const rectangular = (p: { magnitude: number; phaseDegrees: number }): Complex => ({ re: p.magnitude * Math.cos(p.phaseDegrees * Math.PI / 180), im: p.magnitude * Math.sin(p.phaseDegrees * Math.PI / 180) });
function compare(a: AcResultV1, b: AcResultV1) {
  expect(a.frequencyHz).toEqual(b.frequencyHz);
  for (const field of ['voltagePhasors', 'currentPhasors'] as const) {
    expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
    for (const [name, expected] of Object.entries(b[field])) {
      const scale = Math.max(1e-12, ...expected.map(p => p.magnitude));
      expect(a[field][name]).toHaveLength(expected.length);
      expected.forEach((p, i) => {
        const x = rectangular(a[field][name]![i]!), y = rectangular(p);
        expect(Math.hypot(x.re - y.re, x.im - y.im) / scale).toBeLessThanOrEqual(1e-6);
      });
    }
  }
}

describe('native WASM coupled AC', () => {
  it.each([0, 0.8, -0.8])('matches core, text WASM and analytic equations for k=%s', async k => {
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const request = native(document(k));
      if (request.input.format !== 'spice-ts') throw new Error('expected native');
      request.input.document.circuit.components.reverse();
      const actual = await wasm.simulate(request, { requestId: 'native' });
      expect(actual, JSON.stringify(actual)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!actual.ok) throw new Error(actual.error.message);
      const textResult = await wasm.simulate(text(k), { requestId: 'text' });
      if (!textResult.ok) throw new Error(JSON.stringify(textResult.error));
      const a = actual.data.analyses[0], b = (await simulateProtocolV1(request)).analyses[0], c = textResult.data.analyses[0];
      if (a?.type !== 'ac' || b?.type !== 'ac' || c?.type !== 'ac') throw new Error('expected AC');
      compare(a, b); compare(a, c);
      const w = 2 * Math.PI * a.frequencyHz[0]!;
      const jwM = { re: 0, im: w * k * Math.sqrt(0.01 * 0.04) };
      const ratio = div(jwM, { re: 1, im: w * 0.04 / 100 });
      const feedback = mul(jwM, ratio);
      const i1 = div({ re: 1, im: 0 }, { re: 10 - feedback.re / 100, im: w * 0.01 - feedback.im / 100 });
      const expected = mul(ratio, i1), measured = rectangular(a.voltagePhasors.out![0]!);
      expect(Math.hypot(expected.re - measured.re, expected.im - measured.im)).toBeLessThan(1e-6);
    } finally { await wasm.close(); }
  });

  it('rejects malformed couplings and indefinite systems without fallback', async () => {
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

  it('retains analysis and resource bounds', async () => {
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const analysis of [{ type: 'op' }, { type: 'tran', timestep: 1e-5, stopTime: 1e-3 }]) {
        const doc = document(0.8); doc.analyses = [analysis] as SpiceTsCircuitDocumentV1['analyses'];
        expect(await wasm.simulate(native(doc), { requestId: 'unsupported' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
      }
      const mixed = document(0.8);
      mixed.circuit.components.push({ type: 'G', name: 'G1', id: 'G1', ports: [{ name: 'outP', net: 'out' }, { name: 'outN', net: '0' }, { name: 'ctrlP', net: 'in' }, { name: 'ctrlN', net: '0' }], params: { gm: 1 } });
      expect(await wasm.simulate(native(mixed), { requestId: 'mixed' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
      const large = document(0.8);
      for (let i = 0; i < 32; i++) {
        const net = `n${i}`; large.circuit.nets.push(net);
        large.circuit.components.push({ type: 'L', id: `Lx${i}`, name: `Lx${i}`, ports: [{ name: 'p', net }, { name: 'n', net: '0' }], params: { inductance: 1 } });
      }
      expect(await wasm.simulate(native(large), { requestId: 'order' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxSystemOrder' } } });
      for (const limits of [{ maxComponents: 5 }, { maxResultPoints: 2 }, { maxSourceBytes: 1 }]) {
        expect(await wasm.simulate({ ...native(document(0.8)), options: { limits } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
      }
    } finally { await wasm.close(); }
  });
});
