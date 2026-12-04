import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NPN' | 'PNP', source: 'V' | 'I', explicit: boolean) {
  const sign = polarity === 'NPN' ? 1 : -1;
  const scale = source === 'V' ? 1 : -1e-5;
  const v1 = sign * scale * 0.4, v2 = sign * scale * 1.2;
  const params = { waveform: 'exp', v1, v2, ...(explicit ? { td1: 1e-6, tau1: 2e-7, td2: 4e-6, tau2: 5e-7 } : {}) };
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'QM', type: polarity, params: { IS: 1e-14, BF: 120 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'collector', 'base'], components: [
      { type: 'V', id: 'VCC', name: 'VCC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: source, id: `${source}EX`, name: `${source}EX`, ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params },
      { type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { resistance: 100000 } },
      { type: 'R', id: 'RC', name: 'RC', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'collector' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RB', name: 'RB', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'base' }], params: { resistance: 100000 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { capacitance: 1e-8 } },
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'collector' }, { name: 'base', net: 'base' }, { name: 'emitter', net: '0' }], model: 'QM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-7, stopTime: 8e-6 }],
  };
  const input: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document } };
  const text = `VCC supply 0 ${sign * 5}\n${source}EX input 0 EXP(${v1} ${v2}${explicit ? ' 1e-6 2e-7 4e-6 5e-7' : ''})\nRI input 0 100000\nRC supply collector 1000\nRB input base 100000\nC1 collector 0 1e-8\nQ1 collector base 0 QM\n.model QM ${polarity}(IS=1e-14 BF=120)\n.tran 1e-7 8e-6`;
  return { input, text, v1, v2 };
}

it.each((['NPN', 'PNP'] as const).flatMap(p => (['V', 'I'] as const).flatMap(s => [true, false].map(e => [p, s, e] as const))))('native BJT EXP %s %s explicit=%s matches core and text', async (polarity, source, explicit) => {
  const { input, text, v1, v2 } = fixture(polarity, source, explicit);
  const original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    const validation = await engine.validate(input, { requestId: 'native' });
    expect(validation, JSON.stringify(validation)).toMatchObject({ ok: true });
    const result = await engine.simulate(input, { requestId: 'native' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(await engine.simulate(input, { requestId: 'native' })).toMatchObject({ ok: true, data: result.data });
    expect(input).toEqual(original);
    const textResult = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text } }, { requestId: 'text' });
    if (!textResult.ok) throw new Error(JSON.stringify(textResult));
    const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0], textTran = textResult.data.analyses[0];
    if (actual?.type !== 'tran' || core?.type !== 'tran' || textTran?.type !== 'tran') throw new Error('expected transient');
    let maxTime = 0, maxVoltage = 0, maxCurrent = 0, comparisons = 0;
    for (const reference of [core, textTran]) {
      expect(actual.timeS).toHaveLength(reference.timeS.length);
      actual.timeS.forEach((t, i) => { maxTime = Math.max(maxTime, Math.abs(t - reference.timeS[i]!)); });
      expect(maxTime).toBeLessThanOrEqual(1e-12 * 8e-6);
      for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [name, vector] of Object.entries(reference[field])) {
          expect(vector).toHaveLength(reference.timeS.length);
          expect(actual[field][name]).toHaveLength(vector.length);
          vector.forEach((v, i) => {
            const got = actual[field][name]![i]!;
            expect(Number.isFinite(v) && Number.isFinite(got)).toBe(true);
            const delta = Math.abs(v - got); comparisons++;
            if (field === 'voltagesV') maxVoltage = Math.max(maxVoltage, delta); else maxCurrent = Math.max(maxCurrent, delta);
            expect(delta, `${field}.${name}[${i}]`).toBeLessThanOrEqual(field === 'voltagesV' ? 1e-9 : 1e-12);
          });
        }
      }
    }
    const td1 = explicit ? 1e-6 : 1e-7, tau1 = explicit ? 2e-7 : 1e-7;
    const td2 = explicit ? 4e-6 : 2e-7, tau2 = explicit ? 5e-7 : 1e-7;
    let maxAnalytic = 0;
    for (const [i, t] of actual.timeS.entries()) {
      let expected = v1;
      if (t > td1) expected += (v2 - v1) * (1 - Math.exp(-(t - td1) / tau1));
      if (t > td2) expected += (v1 - v2) * (1 - Math.exp(-(t - td2) / tau2));
      const measured = source === 'V' ? actual.voltagesV.input![i]! : -(actual.voltagesV.input![i]! / 100000 + (actual.voltagesV.input![i]! - actual.voltagesV.base![i]!) / 100000);
      const error = Math.abs(measured - expected);
      maxAnalytic = Math.max(maxAnalytic, error);
      expect(error, `analytic ${t}`).toBeLessThanOrEqual(source === 'V' ? 1e-9 : 1e-12);
    }
    expect(actual.timeS.length).toBeGreaterThanOrEqual(8);
    for (const boundary of [td1, td2]) {
      expect(actual.timeS.some(t => t < boundary)).toBe(true);
      expect(actual.timeS.some(t => t > boundary)).toBe(true);
    }
    process.stdout.write(`BJT EXP parity ${JSON.stringify({ polarity, source, explicit, points: actual.timeS.length, comparisons, analyticSamples: actual.timeS.length, maxTime, maxVoltage, maxCurrent, maxAnalytic })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('rejects invalid EXP and unsupported BJT features before simulation', async () => {
  const mutations: [string, (d: SpiceTsCircuitDocumentV1) => void][] = [
    ...(['td1', 'tau1', 'td2', 'tau2'] as const).flatMap(key => [-1, NaN, Infinity, -Infinity].map(value => [`${key}=${value}`, (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.params[key] = value; }] as [string, (d: SpiceTsCircuitDocumentV1) => void])),
    ...(['v1', 'v2'] as const).map(key => [`missing ${key}`, (d: SpiceTsCircuitDocumentV1) => { delete d.circuit.components[1]!.params[key]; }] as [string, (d: SpiceTsCircuitDocumentV1) => void]),
    ['order', d => { Object.assign(d.circuit.components[1]!.params, { td1: 4e-6, td2: 1e-6 }); }],
    ['defaulted order', d => { Object.assign(d.circuit.components[1]!.params, { td1: 0, td2: 1e-8 }); }],
    ['mixed fields', d => { d.circuit.components[1]!.params.rise = 1e-7; }],
    ['unsupported waveform', d => { d.circuit.components[1]!.params.waveform = 'sffm'; }],
    ['model parameter', d => { d.models[0]!.params.VAF = 80; }],
    ['device parameter', d => { d.circuit.components[6]!.params.area = 2; }],
    ['extra device', d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }],
  ];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [label, mutate] of mutations) {
      const { input } = fixture('NPN', 'V', true);
      if (input.input.format !== 'spice-ts') throw new Error('expected native input');
      mutate(input.input.document);
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: label });
        expect(result, `${label} ${method} ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
      }
    }
  } finally { await engine.close(); }
}, 30000);
