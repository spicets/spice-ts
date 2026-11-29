import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const part = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) => ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const points = [{ time: 0, value: 0 }, { time: 0.0003, value: 1 }, { time: 0.0007, value: -0.5 }, { time: 0.001, value: 0.75 }];
function document(kind: 'V' | 'I'): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'primary', 'out'], components: [
    part(kind, `${kind}1`, kind === 'V' ? 'in' : '0', kind === 'V' ? '0' : 'in', { waveform: 'pwl', delay: 0.0002, points }),
    part('R', 'Rs', 'in', 'primary', { resistance: 10 }),
    part('L', 'L1', 'primary', '0', { inductance: 0.01 }),
    part('L', 'L2', 'out', '0', { inductance: 0.04 }),
    part('R', 'R1', 'out', '0', { resistance: 100 }),
    { type: 'K', id: 'K1', name: 'K1', ports: [], params: { inductorA: 'L1', inductorB: 'L2', coupling: 0.8 } },
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.002, maxTimestep: 0.00001 }] } as SpiceTsCircuitDocumentV1;
}
const request = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

it.each([['V', false], ['I', false], ['V', true], ['I', true]] as const)('matches core for delayed PWL %s excitation, repeat=%s', async (kind, repeat) => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const doc = document(kind);
    if (repeat) doc.circuit.components[0]!.params.repeat = 0.0003;
    const input = request(doc);
    const result = await engine.simulate(input, { requestId: kind });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
    const actual = result.data.analyses[0];
    const core = (await simulateProtocolV1(input)).analyses[0];
    if (core?.type !== 'tran') throw new Error('core transient required');
    for (const [field, name] of [['voltagesV', 'primary'], ['voltagesV', 'out'], ['currentsA', 'L1'], ['currentsA', 'L2']] as const) {
      const values = actual[field][name]!, expected = core[field][name]!;
      expect(values).toHaveLength(actual.timeS.length);
      expect(expected).toHaveLength(core.timeS.length);
      let max = 0, count = 0;
      for (const [i, time] of actual.timeS.entries()) {
        const j = core.timeS.findIndex(t => Math.abs(t - time) < 1e-13);
        if (j < 0) continue;
        const error = Math.abs(values[i]! - expected[j]!);
        max = Math.max(max, error); count++;
        expect(error, `${kind} ${name} at ${time}`).toBeLessThanOrEqual(1e-6 + 1e-4 * Math.abs(expected[j]!));
      }
      expect(count).toBe(actual.timeS.length);
      expect(count).toBe(core.timeS.length);
      expect(count).toBeGreaterThan(10);
      expect(Math.max(...expected.map(Math.abs))).toBeGreaterThan(1e-4);
      process.stdout.write(`coupled PWL parity ${JSON.stringify({ kind, repeat, name, count, max })}\n`);
    }
    for (const corner of [0.0002, 0.0005, 0.0009, 0.0012]) expect(actual.timeS.some(t => Math.abs(t - corner) < 1e-13)).toBe(true);
  } finally { await engine.close(); }
}, 30_000);

it('retains typed validation failures for PWL and coupled-inductor errors', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const cases: Array<[string, string, (doc: SpiceTsCircuitDocumentV1) => void]> = [
      ['empty points', 'INVALID_CIRCUIT', d => { d.circuit.components[0]!.params.points = []; }],
      ['descending points', 'INVALID_CIRCUIT', d => { d.circuit.components[0]!.params.points = [{ time: 1, value: 0 }, { time: 0, value: 1 }]; }],
      ['nonfinite point', 'INVALID_REQUEST', d => { d.circuit.components[0]!.params.points = [{ time: 0, value: NaN }]; }],
      ['negative repeat', 'INVALID_CIRCUIT', d => { d.circuit.components[0]!.params.repeat = -1; }],
      ['repeat at end', 'UNSUPPORTED_FEATURE', d => { d.circuit.components[0]!.params.repeat = 0.001; }],
      ['self coupling', 'INVALID_REQUEST', d => { d.circuit.components[5]!.params.inductorB = 'L1'; }],
    ];
    for (const [name, code, mutate] of cases) {
      const doc = document('V'); mutate(doc);
      for (const execute of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        const result = await execute(request(doc), { requestId: name });
        expect(result, name).toMatchObject({ ok: false, error: { code, retryable: false } });
      }
    }
  } finally { await engine.close(); }
}, 30_000);
