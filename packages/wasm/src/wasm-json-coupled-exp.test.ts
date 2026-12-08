import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, number | string>) => ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
function document(type: 'V' | 'I'): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'primary', 'out'], components: [
    component(type, `${type}1`, 'in', '0', { waveform: 'exp', v1: 0.2, v2: -1, td1: 0.0002, tau1: 0.0001, td2: 0.0012, tau2: 0.0002 }),
    component('R', 'Rs', 'in', 'primary', { resistance: 10 }),
    component('L', 'L1', 'primary', '0', { inductance: 0.01 }),
    component('L', 'L2', 'out', '0', { inductance: 0.04 }),
    component('R', 'R1', 'out', '0', { resistance: 100 }),
    { type: 'K', id: 'K1', name: 'K1', ports: [], params: { inductorA: 'L1', inductorB: 'L2', coupling: 0.8 } },
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.003, maxTimestep: 0.00001 }] };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

it.each(['V', 'I'] as const)('matches core for a coupled EXP %s source', async type => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const request = native(document(type));
    const actual = await engine.simulate(request, { requestId: 'coupled-exp' });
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
      const sample = Math.floor(a.timeS.length / 2);
      process.stdout.write(`coupled EXP ${type} ${name}: t=${a.timeS[sample]} core=${expected[sample]} wasm=${values[sample]} maxAbs=${maxError}\n`);
    }
  } finally { await engine.close(); }
});

it('rejects malformed EXP and coupling parameters with typed failures', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const mutations: Array<(d: SpiceTsCircuitDocumentV1) => void> = [
      d => { delete d.circuit.components[0]!.params.v1; },
      d => { d.circuit.components[0]!.params.tau1 = NaN; },
      d => { d.circuit.components[0]!.params.td2 = Infinity; },
      d => { d.circuit.components[0]!.params.frequency = 10; },
      d => { d.circuit.components[0]!.params.dc = 1; },
      d => { d.circuit.components[5]!.params.coupling = 1.1; },
      d => { d.circuit.components[5]!.params.coupling = NaN; },
      d => { d.circuit.components[5]!.params.inductorA = 'missing'; },
    ];
    for (const mutate of mutations) {
      const doc = document('V'); mutate(doc);
      for (const result of [await engine.validate(native(doc), { requestId: 'invalid' }), await engine.simulate(native(doc), { requestId: 'invalid' })]) {
        expect(result).toMatchObject({ ok: false, error: { code: expect.any(String), phase: expect.any(String) } });
      }
    }
  } finally { await engine.close(); }
});
