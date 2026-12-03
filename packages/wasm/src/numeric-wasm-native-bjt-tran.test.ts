import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';

function fixture(polarity: 'NPN' | 'PNP'): SimulationRequestV1 {
  const sign = polarity === 'NPN' ? 1 : -1;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'QM', type: polarity, params: { IS: 1e-14, BF: 120 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'collector', 'base'], components: [
      { type: 'V', id: 'VCC', name: 'VCC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VIN', name: 'VIN', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { waveform: 'pulse', v1: 0, v2: sign * 1.2, delay: 10e-6, rise: 1e-6, fall: 1e-6, width: 30e-6, period: 60e-6 } },
      { type: 'R', id: 'RC', name: 'RC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'collector' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RB', name: 'RB', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'base' }], params: { resistance: 100000 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { capacitance: 10e-9 } },
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'collector' }, { name: 'base', net: 'base' }, { name: 'emitter', net: '0' }], model: 'QM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-6, stopTime: 150e-6 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each(['NPN', 'PNP'] as const)('matches core native transient %s', async polarity => {
  const input = fixture(polarity), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  try {
    const validation = await engine.validate(input, { requestId: 'native' });
    expect(validation, JSON.stringify(validation)).toMatchObject({ ok: true });
    const result = await engine.simulate(input, { requestId: 'native' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'native' });
    expect(repeat).toMatchObject({ ok: true, data: result.data, metadata: { backend: 'spice-ts-wasm' } });
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    expect(await simulateLinearOpWasmV1(input, bytes)).toEqual(result.data);
    expect(instantiate).toHaveBeenCalled();
    expect(conversion).not.toHaveBeenCalled();
    expect(input).toEqual(original);
    const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0];
    if (actual?.type !== 'tran' || core?.type !== 'tran') throw new Error('expected transient');
    expect(actual.timeS).toHaveLength(core.timeS.length);
    let maxTimeDelta = 0, maxVoltageDelta = 0, maxCurrentDelta = 0, samples = 0;
    for (const [i, time] of actual.timeS.entries()) maxTimeDelta = Math.max(maxTimeDelta, Math.abs(time - core.timeS[i]!));
    expect(maxTimeDelta).toBeLessThanOrEqual(1e-12 * 150e-6);
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(core[field]).sort());
      for (const [name, values] of Object.entries(core[field])) {
        expect(values).toHaveLength(core.timeS.length);
        expect(actual[field][name]).toHaveLength(values.length);
        values.forEach((value, i) => {
          const got = actual[field][name]![i]!;
          expect(Number.isFinite(got) && Number.isFinite(value)).toBe(true);
          const delta = Math.abs(got - value); samples++;
          if (field === 'voltagesV') maxVoltageDelta = Math.max(maxVoltageDelta, delta);
          else maxCurrentDelta = Math.max(maxCurrentDelta, delta);
          expect(delta, `${field}.${name}[${i}]`).toBeLessThanOrEqual(field === 'voltagesV' ? 1e-9 : 1e-12);
        });
      }
    }
    expect(Math.max(...actual.voltagesV.collector!) - Math.min(...actual.voltagesV.collector!)).toBeGreaterThan(0.5);
    process.stdout.write(`native BJT transient parity ${JSON.stringify({ polarity, points: actual.timeS.length, samples, maxTimeDelta, maxVoltageDelta, maxCurrentDelta, collectorFirst: actual.voltagesV.collector![0], collectorLast: actual.voltagesV.collector!.at(-1) })}\n`);
  } finally { conversion.mockRestore(); instantiate.mockRestore(); await engine.close(); }
}, 30000);

it('rejects malformed or unsupported native BJT transient requests', async () => {
  const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void, string][] = [
    ['zero timestep', d => { Object.assign(d.analyses[0]!, { timestep: 0 }); }, 'INVALID_REQUEST'],
    ['zero stop', d => { Object.assign(d.analyses[0]!, { stopTime: 0 }); }, 'INVALID_CIRCUIT'],
    ['start after stop', d => { Object.assign(d.analyses[0]!, { startTime: 151e-6 }); }, 'INVALID_CIRCUIT'],
    ['bad max timestep', d => { Object.assign(d.analyses[0]!, { maxTimestep: -1 }); }, 'INVALID_REQUEST'],
    ['model parameter', d => { d.models[0]!.params.VAF = 80; }, 'UNSUPPORTED_FEATURE'],
    ['second transistor', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, name: 'Q2', id: 'Q2' }); }, 'UNSUPPORTED_FEATURE'],
    ['inductor', d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }, 'UNSUPPORTED_FEATURE'],
    ['sffm', d => { d.circuit.components[1]!.params = { waveform: 'sffm', vo: 0, va: 1, fc: 1000, mdi: 1, fs: 100 }; }, 'UNSUPPORTED_FEATURE'],
    ['second analysis', d => { d.analyses.push({ type: 'op' }); }, 'RESOURCE_LIMIT'],
  ];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const method of ['validate', 'simulate'] as const) {
      for (const [label, mutate, code] of cases) {
        const input = fixture('NPN');
        if (input.input.format !== 'spice-ts') throw new Error('expected native input');
        mutate(input.input.document);
        const result = await engine[method](input, { requestId: label });
        expect(result, label + JSON.stringify(result)).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
      }
    }
  } finally { await engine.close(); }
}, 30000);
