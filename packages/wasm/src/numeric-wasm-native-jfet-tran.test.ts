import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

function fixture(polarity: 'NJF' | 'PJF'): SimulationRequestV1 {
  const sign = polarity === 'NJF' ? 1 : -1;
  const document: SpiceTsCircuitDocumentV1 = {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: polarity, params: { LEVEL: 1, VTO: -2, BETA: 0.0001, LAMBDA: 0.02, CGS: 1e-10, CGD: 5e-11 } }], subcircuits: [],
    circuit: { nets: ['supply', 'input', 'gate', 'drain', 'source'], components: [
      { type: 'V', id: 'VDD', name: 'VDD', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: sign * 5 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: '0' }], params: { waveform: 'pulse', v1: -sign * 0.5, v2: -sign * 0.35, delay: 1e-6, rise: 1e-7, fall: 1e-7, width: 2e-6, period: 4e-6 } },
      { type: 'R', id: 'RG', name: 'RG', ports: [{ name: 'p', net: 'input' }, { name: 'n', net: 'gate' }], params: { resistance: 10000 } },
      { type: 'R', id: 'RL', name: 'RL', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'drain' }], params: { resistance: 1000 } },
      { type: 'R', id: 'RS', name: 'RS', ports: [{ name: 'p', net: 'source' }, { name: 'n', net: '0' }], params: { resistance: 100 } },
      { type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { capacitance: 1e-10 } },
      { type: 'J', id: 'J1', name: 'J1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'source' }], model: 'JM', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-7, stopTime: 8e-6 }],
  };
  return { apiVersion: '1', input: { format: 'spice-ts', document } };
}

it.each(['NJF', 'PJF'] as const)('matches core native transient %s with junction charges', async polarity => {
  const input = fixture(polarity), original = structuredClone(input);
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
    let maxError = 0, count = 0, maxTimeDelta = 0;
    for (const [i, time] of actual.timeS.entries()) maxTimeDelta = Math.max(maxTimeDelta, Math.abs(time - core.timeS[i]!));
    expect(maxTimeDelta).toBeLessThanOrEqual(1e-12 * core.timeS.at(-1)!);
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(actual[field]).sort()).toEqual(Object.keys(core[field]).sort());
      for (const [name, values] of Object.entries(core[field])) {
        expect(actual[field][name]).toHaveLength(values.length);
        values.forEach((value, i) => {
          const got = actual[field][name]![i]!;
          expect(Number.isFinite(got) && Number.isFinite(value)).toBe(true);
          const error = Math.abs(got - value);
          maxError = Math.max(maxError, error); count++;
          expect(error, `${field}.${name}[${i}]`).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(value));
        });
      }
    }
    expect(Math.max(...actual.voltagesV.drain!) - Math.min(...actual.voltagesV.drain!)).toBeGreaterThan(0.001);
    process.stdout.write(`native JFET transient parity ${JSON.stringify({ polarity, points: actual.timeS.length, count, maxTimeDelta, maxError })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('enforces transient bounds and rejects unsupported JFET requests', async () => {
  const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void, string][] = [
    ['multiple JFETs', d => { d.circuit.components.push({ ...d.circuit.components.at(-1)!, id: 'J2', name: 'J2' }); }, 'UNSUPPORTED_FEATURE'],
    ['level 2', d => { d.models[0]!.params.LEVEL = 2; }, 'UNSUPPORTED_FEATURE'],
    ['model type', d => { d.models[0]!.type = 'NPN'; }, 'UNSUPPORTED_FEATURE'],
    ['model parameter', d => { d.models[0]!.params.X = 1; }, 'UNSUPPORTED_FEATURE'],
    ['extra model', d => { d.models.push({ ...d.models[0]!, name: 'OTHER' }); }, 'UNSUPPORTED_FEATURE'],
    ['inductor', d => { d.circuit.components.push({ type: 'L', id: 'L1', name: 'L1', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { inductance: 1e-3 } }); }, 'UNSUPPORTED_FEATURE'],
    ['EXP', d => { d.circuit.components[1]!.params = { waveform: 'exp', v1: 0, v2: 1, td1: 1e-6, tau1: 1e-6, td2: 3e-6, tau2: 1e-6 }; }, 'UNSUPPORTED_FEATURE'],
    ['zero timestep', d => { Object.assign(d.analyses[0]!, { timestep: 0 }); }, 'INVALID_REQUEST'],
    ['zero stop', d => { Object.assign(d.analyses[0]!, { stopTime: 0 }); }, 'INVALID_CIRCUIT'],
    ['start after stop', d => { Object.assign(d.analyses[0]!, { startTime: 9e-6 }); }, 'INVALID_CIRCUIT'],
  ];
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const method of ['validate', 'simulate'] as const) {
      for (const [label, mutate, code] of cases) {
        const input = fixture('NJF');
        if (input.input.format !== 'spice-ts') throw new Error('native required');
        mutate(input.input.document);
        expect(await engine[method](input, { requestId: label }), label).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
      }
      for (const limits of [{ maxComponents: 2 }, { maxSourceBytes: 1 }]) {
        expect(await engine[method]({ ...fixture('NJF'), options: { limits } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', phase: 'validation' } });
      }
      expect(await engine[method]({ ...fixture('NJF'), options: { gmin: 1e-12 } }, { requestId: 'options' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE', phase: 'validation' } });
      expect(await engine[method]({ ...fixture('NJF'), outputs: ['v(missing)'] }, { requestId: 'output' })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
    }
    expect(await engine.simulate({ ...fixture('NJF'), options: { limits: { maxResultPoints: 2 } } }, { requestId: 'points-limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
    const selected = await engine.simulate({ ...fixture('NJF'), outputs: ['v(drain)'] }, { requestId: 'selected' });
    if (!selected.ok || selected.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(selected));
    expect(Object.keys(selected.data.analyses[0].voltagesV)).toEqual(['drain']);
    expect(Object.keys(selected.data.analyses[0].currentsA)).toEqual([]);
  } finally { await engine.close(); }
}, 30000);
