import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NJF' | 'PJF', kind: 'V' | 'I', explicit: boolean): SimulationRequestV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.0001, LAMBDA: 0.02, CGS: 1e-10, CGD: 5e-11 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'gate', 'drain', 'source', ...(kind === 'I' ? ['feed'] : [])], components: [
      { type: 'V', id: 'VDD', name: 'VDD', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: kind, id: 'EX', name: 'EX', ports: [{ name: 'p', net: kind === 'V' ? 'input' : '0' }, { name: 'n', net: kind === 'V' ? '0' : 'feed' }], params: { waveform: 'sffm', offset: kind === 'V' ? -sign * 0.5 : -sign * 0.00005, amplitude: kind === 'V' ? 0.15 : 0.000015, modulationIndex: 2, signalFrequency: 50000, ...(explicit ? { carrierFrequency: 500000, delay: 2e-7, signalPhase: 30, carrierPhase: 45 } : {}) } },
      ...(kind === 'I' ? [{ type: 'V', id: 'VSENSE', name: 'VSENSE', ports: [{ name: 'p', net: 'feed' }, { name: 'n', net: 'input' }], params: { dc: 0 } }] : []),
      { type: 'R', id: 'RG', name: 'RG', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'gate' }], params: { resistance: 10000 } },
      ...(kind === 'I' ? [{ type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { resistance: 10000 } }] : []),
      { type: 'R', id: 'RL', name: 'RL', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RS', name: 'RS', ports: [{ name: 'p', net: 'source' }, { name: 'n', net: '0' }], params: { resistance: 100 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-10 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'source' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-7, stopTime: 8e-6 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each([['NJF', 'V', true], ['PJF', 'I', true], ['NJF', 'I', false], ['PJF', 'V', false]] as const)('native SFFM %s %s explicit=%s matches core and formula', async (polarity, kind, explicit) => {
  const input = fixture(polarity, kind, explicit), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    const result = await engine.simulate(input, { requestId: 'native-sffm' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'native-sffm' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(repeat.data).toEqual(result.data);
    expect(input).toEqual(original);
    const a = result.data.analyses[0], b = (await simulateProtocolV1(input)).analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS).toHaveLength(b.timeS.length);
    expect(a.timeS.length).toBeGreaterThan(10);
    expect(a.timeS.every(Number.isFinite)).toBe(true);
    let time = 0, voltage = 0, current = 0;
    for (let i = 0; i < a.timeS.length; i++) time = Math.max(time, Math.abs(a.timeS[i]! - b.timeS[i]!));
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      for (const [name, values] of Object.entries(a[field])) {
        expect(values).toHaveLength(b[field][name]!.length);
        expect(values.every(Number.isFinite)).toBe(true);
        expect(b[field][name]!.every(Number.isFinite)).toBe(true);
        values.forEach((value, i) => { const error = Math.abs(value - b[field][name]![i]!); if (field === 'voltagesV') voltage = Math.max(voltage, error); else current = Math.max(current, error); });
      }
    }
    process.stdout.write(`JFET SFFM parity ${JSON.stringify({ polarity, kind, explicit, samples: a.timeS.length, time, voltage, current })}\n`);
    expect(time).toBeLessThanOrEqual(8e-18);
    expect(voltage).toBeLessThanOrEqual(1e-9);
    expect(current).toBeLessThanOrEqual(1e-12);
    const sign = polarity === 'NJF' ? 1 : -1;
    const offset = kind === 'V' ? -sign * 0.5 : -sign * 0.00005;
    const amplitude = kind === 'V' ? 0.15 : 0.000015;
    const carrier = explicit ? 500000 : 5 / 8e-6;
    const delay = explicit ? 2e-7 : 0;
    // VSENSE current flows from feed to input, matching the source from ground to feed.
    const samples = kind === 'V' ? a.voltagesV.input! : a.currentsA.VSENSE!;
    expect(samples).toBeDefined();
    let analytic = 0, expectedAtMax = 0, actualAtMax = 0;
    for (const [i, t] of a.timeS.entries()) {
      if (i === 0) continue; // Operating point, not transient source evaluation.
      const dt = t - delay;
      const expected = dt <= 0 ? 0 : offset + amplitude * Math.sin(2 * Math.PI * carrier * dt + (explicit ? 45 : 0) * Math.PI / 180 + 2 * Math.sin(2 * Math.PI * 50000 * dt + (explicit ? 30 : 0) * Math.PI / 180));
      const error = Math.abs(samples[i]! - expected);
      if ((dt > 0 && expectedAtMax === 0 && actualAtMax === 0) || error > analytic) { analytic = error; expectedAtMax = expected; actualAtMax = samples[i]!; }
    }
    process.stdout.write(`JFET SFFM analytic ${JSON.stringify({ polarity, kind, explicit, samples: a.timeS.length - 1, analytic, expectedAtMax, actualAtMax })}\n`);
    expect(analytic).toBeLessThanOrEqual(kind === 'V' ? 1e-9 : 1e-12);
    expect(Math.max(...a.voltagesV.drain!) - Math.min(...a.voltagesV.drain!)).toBeGreaterThan(0.001);
  } finally { await engine.close(); }
}, 30000);

it.each(['V', 'I'] as const)('rejects malformed %s SFFM with structured errors', async kind => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const cases: Record<string, unknown>[] = [];
    for (const field of ['offset', 'amplitude', 'carrierFrequency', 'modulationIndex', 'signalFrequency', 'delay', 'signalPhase', 'carrierPhase', 'dc']) {
      for (const value of ['bad', NaN, Infinity, -Infinity]) cases.push({ [field]: value });
    }
    for (const field of ['v1', 'rise', 'frequency', 'phase', 'damping', 'points', 'repeat', 'td1', 'tau1']) cases.push({ [field]: 1 });
    for (const params of cases) {
      const input = fixture('NJF', kind, true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      Object.assign(input.input.document.circuit.components[1]!.params, params);
      for (const method of ['validate', 'simulate'] as const) expect(await engine[method](input, { requestId: 'invalid' }), `${method} ${JSON.stringify(params)}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
    }
    for (const field of ['offset', 'amplitude']) {
      const input = fixture('NJF', kind, true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      delete input.input.document.circuit.components[1]!.params[field];
      for (const method of ['validate', 'simulate'] as const) expect(await engine[method](input, { requestId: 'invalid' })).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
    }
    for (const ports of [[{ name: 'p', net: 'input' }], [{ name: 'p', net: 'input' }, { name: 'p', net: '0' }], [{ name: 'p', net: 'missing' }, { name: 'n', net: '0' }]]) {
      const input = fixture('NJF', kind, true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      input.input.document.circuit.components[1]!.ports = ports;
      for (const method of ['validate', 'simulate'] as const) expect(await engine[method](input, { requestId: 'invalid' })).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
    }
    for (const mutation of ['model', 'device', 'second-jfet'] as const) {
      const input = fixture('NJF', kind, true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      const doc = input.input.document;
      if (mutation === 'model') doc.models.push({ ...doc.models[0]!, name: 'OTHER' });
      else if (mutation === 'device') doc.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } });
      else doc.circuit.components.push({ ...doc.circuit.components[doc.circuit.components.length - 1]!, id: 'J2', name: 'J2' });
      for (const method of ['validate', 'simulate'] as const) expect(await engine[method](input, { requestId: 'invalid' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE', phase: 'validation' } });
    }
  } finally { await engine.close(); }
}, 30000);
