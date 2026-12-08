import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NPN' | 'PNP', kind: 'V' | 'I'): SimulationRequestV1 {
  const sign = polarity === 'NPN' ? 1 : -1;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'QM', type: polarity, params: { IS: 1e-14, BF: 120 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'collector', 'base'], components: [
      { type: 'V', id: 'VCC', name: 'VCC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: kind, id: 'EX', name: 'EX', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { waveform: 'sffm', offset: sign * (kind === 'V' ? 0.65 : -0.0000065), amplitude: kind === 'V' ? 0.03 : 0.0000003, carrierFrequency: 500000, modulationIndex: 2, signalFrequency: 50000, delay: 5e-7, carrierPhase: -sign * 45, signalPhase: sign * 30 } },
      { type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { resistance: 100000 } },
      { type: 'R', id: 'RC', name: 'RC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'collector' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RB', name: 'RB', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'base' }], params: { resistance: 100000 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { capacitance: 1e-8 } },
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'collector' }, { name: 'base', net: 'base' }, { name: 'emitter', net: '0' }], model: 'QM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-7, stopTime: 8e-6 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

function deepFreeze(value: object): void {
  Object.freeze(value);
  for (const child of Object.values(value)) if (child && typeof child === 'object' && !Object.isFrozen(child)) deepFreeze(child);
}

it.each((['NPN', 'PNP'] as const).flatMap(p => (['V', 'I'] as const).map(s => [p, s] as const)))('native BJT SFFM %s %s matches core and analytic source', async (polarity, kind) => {
  const input = fixture(polarity, kind), original = structuredClone(input);
  deepFreeze(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm).toMatchObject({ fallback: 'reject', limits: { memoryPages: 3 } });
    const result = await engine.simulate(input, { requestId: 'native' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(await engine.simulate(input, { requestId: 'native' })).toMatchObject({ ok: true, data: result.data });
    expect(input).toEqual(original);
    const actual = result.data.analyses[0], core = (await simulateProtocolV1(fixture(polarity, kind))).analyses[0];
    if (actual?.type !== 'tran' || core?.type !== 'tran') throw new Error('transient required');
    expect(actual.timeS).toHaveLength(core.timeS.length);
    let maxTime = 0, maxVoltage = 0, maxCurrent = 0, comparisons = 0;
    actual.timeS.forEach((t, i) => { maxTime = Math.max(maxTime, Math.abs(t - core.timeS[i]!)); });
    expect(maxTime).toBeLessThanOrEqual(8e-18);
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(core[field]).sort());
      for (const [name, values] of Object.entries(core[field])) {
        expect(actual[field][name]).toHaveLength(values.length);
        values.forEach((v, i) => {
          const got = actual[field][name]![i]!;
          expect(Number.isFinite(v) && Number.isFinite(got)).toBe(true);
          const error = Math.abs(got - v); comparisons++;
          if (field === 'voltagesV') maxVoltage = Math.max(maxVoltage, error); else maxCurrent = Math.max(maxCurrent, error);
          expect(error, `${field}.${name}[${i}]`).toBeLessThanOrEqual(1e-6 + 1e-3 * Math.abs(v));
        });
      }
    }
    const sign = polarity === 'NPN' ? 1 : -1;
    let maxAnalytic = 0, analyticSamples = 0;
    for (const [i, t] of actual.timeS.entries()) {
      if (i === 0) continue;
      const dt = t - 5e-7;
      const expected = dt <= 0 ? 0 : sign * (kind === 'V' ? 0.65 : -0.0000065) + (kind === 'V' ? 0.03 : 0.0000003) * Math.sin(2 * Math.PI * 500000 * dt - sign * Math.PI / 4 + 2 * Math.sin(2 * Math.PI * 50000 * dt + sign * Math.PI / 6));
      const measured = kind === 'V' ? actual.voltagesV.input![i]! : -(actual.voltagesV.input![i]! / 100000 + (actual.voltagesV.input![i]! - actual.voltagesV.base![i]!) / 100000);
      const error = Math.abs(measured - expected); maxAnalytic = Math.max(maxAnalytic, error); analyticSamples++;
      expect(error, `analytic ${t}`).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected));
    }
    expect(analyticSamples).toBeGreaterThanOrEqual(12);
    expect(actual.timeS.slice(1).some(t => t < 5e-7)).toBe(true);
    expect(actual.timeS.some(t => t > 5e-7)).toBe(true);
    process.stdout.write(`BJT SFFM parity ${JSON.stringify({ polarity, kind, points: actual.timeS.length, comparisons, analyticSamples, maxTime, maxVoltage, maxCurrent, maxAnalytic })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('preserves SFFM validation, BJT boundaries and resource limits', async () => {
  const mutations: [string, (d: SpiceTsCircuitDocumentV1) => void, string][] = [
    ['missing offset', d => { delete d.circuit.components[1]!.params.offset; }, 'INVALID_CIRCUIT'],
    ['nonfinite amplitude', d => { d.circuit.components[1]!.params.amplitude = Infinity; }, 'INVALID_REQUEST'],
    ['mixed waveform', d => { d.circuit.components[1]!.params.rise = 1; }, 'UNSUPPORTED_FEATURE'],
    ['extra transistor', d => { d.circuit.components.push({ ...d.circuit.components[6]!, id: 'Q2', name: 'Q2' }); }, 'UNSUPPORTED_FEATURE'],
    ['inductor', d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }, 'UNSUPPORTED_FEATURE'],
    ['model parameter', d => { d.models[0]!.params.VAF = 80; }, 'UNSUPPORTED_FEATURE'],
  ];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [label, mutate, code] of mutations) {
      const input = fixture('NPN', 'V');
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      mutate(input.input.document);
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: label });
        expect(result, `${label} ${method} ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
      }
    }
    for (const limits of [{ maxComponents: 2 }, { maxSourceBytes: 1 }, { maxResultPoints: 2 }]) {
      const result = await engine.simulate({ ...fixture('NPN', 'V'), options: { limits } }, { requestId: 'limit' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
    }
    const selected = await engine.simulate({ ...fixture('NPN', 'V'), outputs: ['v(collector)'] }, { requestId: 'selected' });
    if (!selected.ok || selected.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(selected));
    expect(Object.keys(selected.data.analyses[0].voltagesV)).toEqual(['collector']);
    expect(Object.keys(selected.data.analyses[0].currentsA)).toEqual([]);
  } finally { await engine.close(); }
}, 30000);
