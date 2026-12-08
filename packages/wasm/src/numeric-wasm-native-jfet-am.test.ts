import { expect, it, vi } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const spies = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, parseTitleless: (...args: Parameters<typeof core.parseTitleless>) => { spies.parse(); return core.parseTitleless(...args); } };
});

function fixture(polarity: 'NJF' | 'PJF', kind: 'V' | 'I'): SimulationRequestV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  const scale = kind === 'V' ? 1 : 0.0001;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.0001, LAMBDA: 0.02, CGS: 1e-10, CGD: 5e-11 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'gate', 'drain', 'source', ...(kind === 'I' ? ['feed'] : [])], components: [
      { type: 'V', id: 'VDD', name: 'VDD', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: kind, id: 'EX', name: 'EX', ports: [{ name: 'p', net: kind === 'V' ? 'input' : '0' }, { name: 'n', net: kind === 'V' ? '0' : 'feed' }], params: { waveform: 'am', offset: -sign * 0.5 * scale, carrierAmplitude: sign * 0.15 * scale, modulationAmplitude: sign * 0.08 * scale, modulationFrequency: 1000, carrierFrequency: 10000, delay: 0.00005, modulationPhase: 30, carrierPhase: 45 } },
      ...(kind === 'I' ? [{ type: 'V', id: 'VSENSE', name: 'VSENSE', ports: [{ name: 'p', net: 'feed' }, { name: 'n', net: 'input' }], params: { dc: 0 } }] : []),
      { type: 'R', id: 'RG', name: 'RG', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'gate' }], params: { resistance: 10000 } },
      ...(kind === 'I' ? [{ type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { resistance: 10000 } }] : []),
      { type: 'R', id: 'RL', name: 'RL', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RS', name: 'RS', ports: [{ name: 'p', net: 'source' }, { name: 'n', net: '0' }], params: { resistance: 100 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-10 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'source' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 0.0000025, maxTimestep: 0.0000025, stopTime: 0.0031 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each([['NJF', 'V'], ['NJF', 'I'], ['PJF', 'V'], ['PJF', 'I']] as const)('native JFET AM %s %s matches core and analytic drive', async (polarity, kind) => {
  const input = fixture(polarity, kind), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    spies.parse.mockClear();
    const result = await engine.simulate(input, { requestId: 'am' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'am' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(repeat.data).toEqual(result.data);
    expect(spies.parse).not.toHaveBeenCalled();
    expect(input).toEqual(original);
    const a = result.data.analyses[0], b = (await simulateProtocolV1(input)).analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS).toHaveLength(b.timeS.length);
    expect(a.timeS.length).toBeGreaterThan(1200);
    const metrics: Record<string, { max: number; rms: number }> = {};
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      for (const [name, values] of Object.entries(a[field])) {
        const reference = b[field][name]!;
        expect(values).toHaveLength(reference.length);
        const peak = Math.max(field === 'voltagesV' ? 1e-6 : 1e-9, ...reference.map(Math.abs));
        const errors = values.map((value, i) => Math.abs(value - reference[i]!) / peak);
        const max = Math.max(...errors), rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
        metrics[`${field}.${name}`] = { max, rms };
        expect(max).toBeLessThanOrEqual(0.01);
        expect(rms).toBeLessThanOrEqual(0.01);
      }
    }
    const scale = kind === 'V' ? 1 : 0.0001, sign = polarity === 'NJF' ? 1 : -1;
    const samples = kind === 'V' ? a.voltagesV.input! : a.currentsA.VSENSE!;
    let analytic = 0, before = 0, after = 0, time = 0;
    for (const [i, t] of a.timeS.entries()) {
      time = Math.max(time, Math.abs(t - b.timeS[i]!));
      if (i === 0) continue;
      const dt = t - 0.00005;
      const expected = dt <= 0 ? 0 : sign * scale * (-0.5 + (0.15 + 0.08 * Math.sin(2 * Math.PI * 1000 * dt + Math.PI / 6)) * Math.sin(2 * Math.PI * 10000 * dt + Math.PI / 4));
      if (dt <= 0) before++; else after++;
      analytic = Math.max(analytic, Math.abs(samples[i]! - expected));
    }
    expect(before).toBeGreaterThanOrEqual(10);
    expect(after).toBeGreaterThanOrEqual(10);
    expect(time).toBeLessThanOrEqual(1e-15);
    expect(analytic).toBeLessThanOrEqual(kind === 'V' ? 1e-9 : 1e-12);
    expect(Math.max(...a.voltagesV.drain!) - Math.min(...a.voltagesV.drain!)).toBeGreaterThan(0.001);
    process.stdout.write(`JFET AM ${JSON.stringify({ polarity, kind, samples: a.timeS.length, before, after, time, analytic, metrics })}\n`);
  } finally { await engine.close(); }
}, 30000);

it.each(['V', 'I'] as const)('rejects invalid AM and preserves JFET bounds for %s sources', async kind => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const mutations: ((d: SpiceTsCircuitDocumentV1) => void)[] = [];
    for (const field of ['offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc']) {
      for (const value of ['bad', NaN, Infinity, -Infinity]) mutations.push(d => { d.circuit.components[1]!.params[field] = value; });
    }
    for (const field of ['offset', 'carrierAmplitude']) mutations.push(d => { delete d.circuit.components[1]!.params[field]; });
    for (const field of ['modulationFrequency', 'carrierFrequency']) for (const value of [0, -1]) mutations.push(d => { d.circuit.components[1]!.params[field] = value; });
    for (const field of ['amplitude', 'v1', 'points', 'modulationIndex', 'signalFrequency']) mutations.push(d => { d.circuit.components[1]!.params[field] = 1; });
    mutations.push(d => { d.circuit.components.at(-1)!.model = 'UNKNOWN'; });
    mutations.push(d => { d.models[0]!.params.LEVEL = 2; });
    mutations.push(d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { inductance: 0.001 } }); });
    mutations.push(d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, id: 'J2', name: 'J2' }); });
    mutations.push(d => { d.analyses.push({ type: 'op' }); });
    for (const [index, mutate] of mutations.entries()) {
      const input = fixture('NJF', kind);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      mutate(input.input.document);
      for (const method of ['validate', 'simulate'] as const) {
        expect(await engine[method](input, { requestId: 'invalid' }), `${kind} case ${index} ${method}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
      }
    }
    const limited = fixture('NJF', kind);
    limited.options = { limits: { maxComponents: 1 } };
    for (const method of ['validate', 'simulate'] as const) expect(await engine[method](limited, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: expect.any(String) } });
  } finally { await engine.close(); }
}, 30000);
