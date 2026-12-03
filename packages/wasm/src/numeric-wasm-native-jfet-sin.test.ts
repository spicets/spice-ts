import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NJF' | 'PJF', source: 'V' | 'I', explicit: boolean): SimulationRequestV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  const params = { waveform: 'sin', offset: source === 'V' ? -sign * 0.5 : 0, amplitude: source === 'V' ? 0.15 : 0.000015, frequency: 250000, ...(explicit ? { delay: 0.000001, damping: 30000, phase: 37 } : polarity === 'PJF' && source === 'V' ? { delay: 0, damping: 0, phase: 0 } : {}) };
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.0001, LAMBDA: 0.02, CGS: 1e-10, CGD: 5e-11 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'gate', 'drain', 'source'], components: [
      { type: 'V', id: 'VDD', name: 'VDD', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: source, id: `${source}G`, name: `${source}G`, ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params },
      { type: 'R', id: 'RG', name: 'RG', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'gate' }], params: { resistance: 10000 } },
      { type: 'R', id: 'RI', name: 'RI', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { resistance: 100000 } },
      { type: 'R', id: 'RL', name: 'RL', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RS', name: 'RS', ports: [{ name: 'p', net: 'source' }, { name: 'n', net: '0' }], params: { resistance: 100 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-10 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'source' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-7, stopTime: 8e-6 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each([['NJF', 'V', true], ['PJF', 'I', false], ['NJF', 'I', true], ['PJF', 'V', false]] as const)('matches core SIN transient %s %s explicit=%s', async (polarity, source, explicit) => {
  const input = fixture(polarity, source, explicit), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const result = await engine.simulate(input, { requestId: 'native' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'native' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(result.data).toEqual(repeat.data);
    expect(input).toEqual(original);
    const actual = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0];
    if (actual?.type !== 'tran' || core?.type !== 'tran') throw new Error('expected transient');
    expect(actual.timeS).toHaveLength(core.timeS.length);
    let maxTimeDelta = 0, maxVoltageError = 0, maxCurrentError = 0;
    for (const [i, time] of actual.timeS.entries()) maxTimeDelta = Math.max(maxTimeDelta, Math.abs(time - core.timeS[i]!));
    expect(maxTimeDelta).toBeLessThanOrEqual(1e-12 * 8e-6);
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(core[field]).sort());
      for (const [name, values] of Object.entries(core[field])) {
        expect(actual[field][name]).toHaveLength(values.length);
        values.forEach((value, i) => {
          const got = actual[field][name]![i]!;
          expect(Number.isFinite(got) && Number.isFinite(value)).toBe(true);
          const error = Math.abs(got - value);
          if (field === 'voltagesV') maxVoltageError = Math.max(maxVoltageError, error);
          else maxCurrentError = Math.max(maxCurrentError, error);
          expect(error, `${field}.${name}[${i}]`).toBeLessThanOrEqual(field === 'voltagesV' ? 1e-9 : 1e-12);
        });
      }
    }
    // Independent SPICE SIN definition: before TD use the initial phase value;
    // afterwards apply the delayed sinusoid and exponential damping (phase in degrees).
    const offset = source === 'V' ? (polarity === 'NJF' ? -0.5 : 0.5) : 0;
    const amplitude = source === 'V' ? 0.15 : 0.000015;
    const delay = explicit ? 1e-6 : 0, damping = explicit ? 30000 : 0;
    const phase = explicit ? 37 * Math.PI / 180 : 0;
    let maxAnalyticError = 0;
    for (const [i, time] of actual.timeS.entries()) {
      const elapsed = Math.max(0, time - delay);
      const reference = offset + amplitude * Math.sin(2 * Math.PI * 250000 * elapsed + phase) * Math.exp(-damping * elapsed);
      // For the current source, KCL at input gives source current from the two resistors.
      const measured = source === 'V' ? actual.voltagesV.input![i]!
        : -(actual.voltagesV.input![i]! / 100000 + (actual.voltagesV.input![i]! - actual.voltagesV.gate![i]!) / 10000);
      const error = Math.abs(measured - reference);
      maxAnalyticError = Math.max(maxAnalyticError, error);
      expect(error, `analytic SIN ${source} at ${time}s`).toBeLessThanOrEqual(source === 'V' ? 1e-9 : 1e-12);
    }
    expect(Math.max(...actual.voltagesV.drain!) - Math.min(...actual.voltagesV.drain!)).toBeGreaterThan(0.001);
    process.stdout.write(`native JFET SIN parity ${JSON.stringify({ polarity, source, explicit, points: actual.timeS.length, maxTimeDelta, maxVoltageError, maxCurrentError, maxAnalyticError })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('rejects invalid SIN parameters and unsupported topology without fallback', async () => {
  const mutations: [string, (doc: SpiceTsCircuitDocumentV1) => void][] = [
    ...(['frequency', 'damping'] as const).flatMap(key => [-1, Number.NaN, Number.POSITIVE_INFINITY].map(value => [`${key}=${value}`, (doc: SpiceTsCircuitDocumentV1) => { doc.circuit.components[1]!.params[key] = value; }] as [string, (doc: SpiceTsCircuitDocumentV1) => void])),
    ['mixed waveform', doc => { doc.circuit.components[1]!.params.v1 = 1; }],
    ['extra device', doc => { doc.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }],
    ['extra model', doc => { doc.models.push({ ...doc.models[0]!, name: 'OTHER' }); }],
  ];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [label, mutate] of mutations) {
      const input = fixture('NJF', 'V', true);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      mutate(input.input.document);
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: label });
        expect(result, label).toMatchObject({ ok: false, error: { phase: 'validation' } });
        if (result.ok) throw new Error(`unexpected success: ${label}`);
        expect(['INVALID_CIRCUIT', 'INVALID_REQUEST', 'UNSUPPORTED_FEATURE']).toContain(result.error.code);
      }
    }
  } finally { await engine.close(); }
}, 30000);
