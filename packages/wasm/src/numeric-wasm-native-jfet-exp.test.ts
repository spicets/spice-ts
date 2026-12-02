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
      { type: kind, id: 'EX', name: 'EX', ports: [{ name: 'p', net: kind === 'V' ? 'input' : '0' }, { name: 'n', net: kind === 'V' ? '0' : 'feed' }], params: { waveform: 'exp', v1: kind === 'V' ? -sign * 0.5 : -sign * 0.00005, v2: kind === 'V' ? -sign * 0.35 : -sign * 0.000035, ...(explicit ? { td1: 1e-6, tau1: 2e-7, td2: 4e-6, tau2: 5e-7 } : {}) } },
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

it.each([['NJF', 'V', true], ['PJF', 'I', true], ['NJF', 'V', false], ['PJF', 'I', false]] as const)('native EXP %s %s explicit=%s matches core', async (polarity, kind, explicit) => {
  const input = fixture(polarity, kind, explicit), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    const result = await engine.simulate(input, { requestId: 'native-exp' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'native-exp' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(repeat.data).toEqual(result.data);
    expect(input).toEqual(original);
    const a = result.data.analyses[0], b = (await simulateProtocolV1(input)).analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS).toHaveLength(b.timeS.length);
    let time = 0, voltage = 0, current = 0;
    for (let i = 0; i < a.timeS.length; i++) time = Math.max(time, Math.abs(a.timeS[i]! - b.timeS[i]!));
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      for (const [name, values] of Object.entries(a[field])) {
        expect(values).toHaveLength(b[field][name]!.length);
        values.forEach((value, i) => { const error = Math.abs(value - b[field][name]![i]!); if (field === 'voltagesV') voltage = Math.max(voltage, error); else current = Math.max(current, error); });
      }
    }
    process.stdout.write(`JFET EXP parity ${JSON.stringify({ polarity, kind, explicit, samples: a.timeS.length, time, voltage, current })}\n`);
    expect(time).toBeLessThanOrEqual(8e-18);
    expect(voltage).toBeLessThanOrEqual(1e-9);
    expect(current).toBeLessThanOrEqual(1e-12);
    const sign = polarity === 'NJF' ? 1 : -1;
    const v1 = kind === 'V' ? -sign * 0.5 : -sign * 0.00005;
    const v2 = kind === 'V' ? -sign * 0.35 : -sign * 0.000035;
    const td1 = explicit ? 1e-6 : 1e-7, tau1 = explicit ? 2e-7 : 1e-7;
    const td2 = explicit ? 4e-6 : 2e-7, tau2 = explicit ? 5e-7 : 1e-7;
    const samples = kind === 'V' ? a.voltagesV.input! : a.currentsA.VSENSE!;
    expect(samples, JSON.stringify(Object.keys(a.currentsA))).toBeDefined();
    let analytic = 0;
    for (const [i, t] of a.timeS.entries()) {
      let expected = v1;
      if (t > td1) expected += (v2 - v1) * (1 - Math.exp(-(t - td1) / tau1));
      if (t > td2) expected += (v1 - v2) * (1 - Math.exp(-(t - td2) / tau2));
      analytic = Math.max(analytic, Math.abs(samples[i]! - expected));
    }
    expect(analytic).toBeLessThanOrEqual(Math.max(1e-12, 1e-9 * Math.abs(v1)));
    process.stdout.write(`JFET EXP analytic ${JSON.stringify({ polarity, kind, explicit, analytic })}\n`);
    expect(Math.max(...a.voltagesV.drain!) - Math.min(...a.voltagesV.drain!)).toBeGreaterThan(0.001);
  } finally { await engine.close(); }
}, 30000);

it('rejects negative and inconsistent EXP timing', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const cases: Record<string, number | string>[] = [{ td1: -1e-6 }, { tau1: -1e-6 }, { td2: -1e-6 }, { tau2: -1e-6 }, { td1: 4e-6, td2: 1e-6 }, { td1: 0, td2: 1e-8 }, { rise: 1e-7 }, { offset: 1 }];
    for (const key of ['td1', 'tau1', 'td2', 'tau2']) for (const value of [NaN, Infinity, -Infinity]) cases.push({ [key]: value });
    for (const timing of cases) {
      const input = fixture('NJF', 'V', true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      Object.assign(input.input.document.circuit.components[1]!.params, timing);
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: 'invalid' });
        expect(result, `${method} ${JSON.stringify(timing)} ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: expect.any(String) } });
      }
    }
    for (const mutation of ['model', 'device'] as const) {
      const input = fixture('NJF', 'V', true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      const document = input.input.document;
      if (mutation === 'model') document.models.push({ ...document.models[0]!, name: 'OTHER' });
      else document.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } });
      for (const method of ['validate', 'simulate'] as const) expect(await engine[method](input, { requestId: mutation })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE', phase: 'validation' } });
    }
  } finally { await engine.close(); }
});
