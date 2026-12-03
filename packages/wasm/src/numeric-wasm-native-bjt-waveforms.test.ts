import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NPN' | 'PNP', source: 'V' | 'I', waveform: 'sin' | 'pwl') {
  const sign = polarity === 'NPN' ? 1 : -1;
  const scale = source === 'V' ? 1 : -1e-5;
  const values = [0.4, 1.2, 0.6, 1.1].map(x => sign * scale * x);
  const times = [0, 2e-6, 4e-6, 6e-6];
  const params: SpiceTsCircuitDocumentV1['circuit']['components'][number]['params'] = waveform === 'sin'
    ? { waveform, offset: sign * scale * 0.8, amplitude: sign * scale * 0.4, frequency: 250000, delay: 1e-6, damping: 30000, phase: 37 }
    : { waveform, points: times.map((time, i) => ({ time, value: values[i]! })) };
  const wave = waveform === 'sin' ? `SIN(${sign * scale * 0.8} ${sign * scale * 0.4} 250000 1e-6 30000 37)` : `PWL(${times.map((t, i) => `${t} ${values[i]}`).join(' ')})`;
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
  const text = `VCC supply 0 ${sign * 5}\n${source}EX input 0 ${wave}\nRI input 0 100000\nRC supply collector 1000\nRB input base 100000\nC1 collector 0 1e-8\nQ1 collector base 0 QM\n.model QM ${polarity}(IS=1e-14 BF=120)\n.tran 1e-7 8e-6`;
  return { input, text, values, times, sign, scale };
}

it.each((['NPN', 'PNP'] as const).flatMap(p => (['V', 'I'] as const).flatMap(s => (['sin', 'pwl'] as const).map(w => [p, s, w] as const))))('native BJT %s %s %s matches core and text', async (polarity, source, waveform) => {
  const { input, text, values, times, sign, scale } = fixture(polarity, source, waveform);
  const original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    const validation = await engine.validate(input, { requestId: 'native' });
    expect(validation, JSON.stringify(validation)).toMatchObject({ ok: true });
    const result = await engine.simulate(input, { requestId: 'native' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'native' });
    expect(repeat).toMatchObject({ ok: true, data: result.data });
    expect(input).toEqual(original);
    const textResult = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text } }, { requestId: 'text' });
    if (!textResult.ok) throw new Error(JSON.stringify(textResult));
    const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0], textTran = textResult.data.analyses[0];
    if (actual?.type !== 'tran' || core?.type !== 'tran' || textTran?.type !== 'tran') throw new Error('expected transient');
    let maxTime = 0, maxVoltage = 0, maxCurrent = 0, samples = 0;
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
            const delta = Math.abs(v - got); samples++;
            if (field === 'voltagesV') maxVoltage = Math.max(maxVoltage, delta); else maxCurrent = Math.max(maxCurrent, delta);
            expect(delta, `${field}.${name}[${i}]`).toBeLessThanOrEqual(field === 'voltagesV' ? 1e-9 : 1e-12);
          });
        }
      }
    }
    let maxAnalytic = 0;
    for (const [i, t] of actual.timeS.entries()) {
      const elapsed = Math.max(0, t - 1e-6);
      const segment = Math.min(2, Math.max(0, times.findIndex((x, n) => n > 0 && t <= x) - 1));
      const expected = waveform === 'sin' ? sign * scale * (0.8 + 0.4 * Math.sin(2 * Math.PI * 250000 * elapsed + 37 * Math.PI / 180) * Math.exp(-30000 * elapsed))
        : t >= times[3]! ? values[3]! : values[segment]! + (values[segment + 1]! - values[segment]!) * (t - times[segment]!) / (times[segment + 1]! - times[segment]!);
      const measured = source === 'V' ? actual.voltagesV.input![i]! : -(actual.voltagesV.input![i]! / 100000 + (actual.voltagesV.input![i]! - actual.voltagesV.base![i]!) / 100000);
      maxAnalytic = Math.max(maxAnalytic, Math.abs(measured - expected));
      expect(Math.abs(measured - expected), `analytic ${t}`).toBeLessThanOrEqual(source === 'V' ? 1e-9 : 1e-12);
    }
    expect(actual.timeS.length).toBeGreaterThanOrEqual(8);
    expect(actual.timeS.some(t => t > 0 && t < 1e-6)).toBe(true);
    if (waveform === 'pwl') for (const corner of times) expect(Math.min(...actual.timeS.map(t => Math.abs(t - corner)))).toBeLessThanOrEqual(1e-12 * 8e-6);
    expect(Math.max(...actual.voltagesV.collector!) - Math.min(...actual.voltagesV.collector!)).toBeGreaterThan(0.001);
    process.stdout.write(`BJT waveform parity ${JSON.stringify({ polarity, source, waveform, points: actual.timeS.length, samples, analyticSamples: actual.timeS.length, maxTime, maxVoltage, maxCurrent, maxAnalytic })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('rejects malformed waveforms and preserves BJT boundaries', async () => {
  const mutations: [string, 'sin' | 'pwl', (doc: SpiceTsCircuitDocumentV1) => void][] = [
    ...(['offset', 'amplitude', 'frequency', 'delay', 'damping', 'phase'] as const).map(key => [key, 'sin', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[1]!.params[key] = Infinity; }] as [string, 'sin', (d: SpiceTsCircuitDocumentV1) => void]),
    ['missing SIN amplitude', 'sin', d => { delete d.circuit.components[1]!.params.amplitude; }],
    ['empty PWL', 'pwl', d => { d.circuit.components[1]!.params.points = []; }],
    ['unordered PWL', 'pwl', d => { d.circuit.components[1]!.params.points = [{ time: 1, value: 0 }, { time: 0, value: 1 }]; }],
    ['nonfinite PWL', 'pwl', d => { d.circuit.components[1]!.params.points = [{ time: 0, value: NaN }]; }],
    ['unsupported waveform', 'sin', d => { d.circuit.components[1]!.params.waveform = 'exp'; }],
    ['model parameter', 'sin', d => { d.models[0]!.params.VAF = 80; }],
    ['extra device', 'sin', d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'collector' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }],
  ];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [label, wave, mutate] of mutations) {
      const { input } = fixture('NPN', 'V', wave);
      if (input.input.format !== 'spice-ts') throw new Error('expected native input');
      mutate(input.input.document);
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: label });
        expect(result, `${label} ${method}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
      }
    }
  } finally { await engine.close(); }
}, 30000);
