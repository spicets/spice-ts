import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, number | string>) => ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
function document(type: 'V' | 'I'): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'primary', 'out'], components: [
    component(type, `${type}1`, 'in', '0', { waveform: 'sffm', offset: 0.2, amplitude: 1, carrierFrequency: 1000, modulationIndex: 1.5, signalFrequency: 250 }),
    component('R', 'Rs', 'in', 'primary', { resistance: 10 }),
    component('L', 'L1', 'primary', '0', { inductance: 0.01 }),
    component('L', 'L2', 'out', '0', { inductance: 0.04 }),
    component('R', 'R1', 'out', '0', { resistance: 100 }),
    { type: 'K', id: 'K1', name: 'K1', ports: [], params: { inductorA: 'L1', inductorB: 'L2', coupling: 0.8 } },
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.003, maxTimestep: 0.00001 }] };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

it.each(['V', 'I'] as const)('matches core for a coupled SFFM %s source', async type => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const request = native(document(type));
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    expect(await engine.validate(request, { requestId: 'valid' })).toMatchObject({ ok: true });
    const actual = await engine.simulate(request, { requestId: 'coupled-sffm' });
    const core = await simulateProtocolV1(request);
    if (!actual.ok) throw new Error(JSON.stringify(actual));
    expect(actual.metadata.backend).toBe('spice-ts-wasm');
    const a = actual.data.analyses[0], b = core.analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS.length).toBeGreaterThan(10);
    expect(a.timeS.length).toBe(b.timeS.length);
    for (const [field, name] of [['voltagesV', 'primary'], ['voltagesV', 'out'], ['currentsA', 'L1'], ['currentsA', 'L2']] as const) {
      const values = a[field][name]!, expected = b[field][name]!;
      expect(values).toHaveLength(a.timeS.length);
      expect(expected).toHaveLength(b.timeS.length);
      let maxError = 0;
      for (let i = 0; i < a.timeS.length; i++) {
        expect(Math.abs(a.timeS[i]! - b.timeS[i]!)).toBeLessThan(1e-13);
        const error = Math.abs(values[i]! - expected[i]!);
        maxError = Math.max(maxError, error);
        expect(error, `${type} ${name} at ${a.timeS[i]}`).toBeLessThanOrEqual(1e-6 + 1e-4 * Math.abs(expected[i]!));
      }
      expect(Math.max(...expected.map(Math.abs))).toBeGreaterThan(1e-4);
      const sample = Math.floor(a.timeS.length / 2);
      process.stdout.write(`coupled SFFM ${type} ${name}: t=${a.timeS[sample]} core=${expected[sample]} wasm=${values[sample]} maxAbs=${maxError}\n`);
    }
  } finally { await engine.close(); }
});


it.each(['V', 'I'] as const)('accepts defaulted SFFM parameters for coupled %s', async type => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const doc = document(type);
    doc.circuit.components[0]!.params = { waveform: 'sffm', offset: 0.2, amplitude: 1 };
    const request = native(doc);
    expect(await engine.validate(request, { requestId: 'defaults' })).toMatchObject({ ok: true });
    const result = await engine.simulate(request, { requestId: 'defaults' });
    const core = await simulateProtocolV1(request);
    if (!result.ok || result.data.analyses[0]?.type !== 'tran' || core.analyses[0]?.type !== 'tran') throw new Error('transient required');
    const a = result.data.analyses[0], b = core.analyses[0];
    expect(a.timeS).toHaveLength(b.timeS.length);
    for (const [field, name] of [['voltagesV', 'primary'], ['voltagesV', 'out'], ['currentsA', 'L1'], ['currentsA', 'L2']] as const) {
      expect(a[field][name]).toHaveLength(a.timeS.length);
      for (let i = 0; i < a.timeS.length; i++) {
        expect(Math.abs(a.timeS[i]! - b.timeS[i]!)).toBeLessThan(1e-13);
        expect(Math.abs(a[field][name]![i]! - b[field][name]![i]!)).toBeLessThanOrEqual(1e-6 + 1e-4 * Math.abs(b[field][name]![i]!));
      }
    }
  } finally { await engine.close(); }
});

it.each(['V', 'I'] as const)('rejects malformed coupled SFFM %s parameters', async type => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [field, value, code] of [['offset', 'bad', 'INVALID_CIRCUIT'], ['amplitude', undefined, 'INVALID_CIRCUIT'], ['modulationIndex', NaN, 'INVALID_REQUEST'], ['carrierFrequency', Infinity, 'INVALID_REQUEST'], ['signalFrequency', 'bad', 'INVALID_CIRCUIT']] as const) {
      const doc = document(type);
      if (value === undefined) delete doc.circuit.components[0]!.params[field];
      else doc.circuit.components[0]!.params[field] = value;
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        expect(await execute(native(doc), { requestId: 'invalid' }), field).toMatchObject({ ok: false, error: { code, phase: 'validation', retryable: false } });
      }
    }
  } finally { await engine.close(); }
});
