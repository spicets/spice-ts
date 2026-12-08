import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

// Original test circuits and waveforms, authored for spice-ts under the MIT license.
const component = (type: string, name: string, nets: string[], params: Record<string, unknown>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
const points = [0, 1, 0, 1, 0].map((value, i) => ({ time: i * 0.001, value }));
const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in'], components: [component('V', 'V1', ['in', '0'], { waveform: 'pwl', points, repeat: 0 }), component('R', 'R1', ['in', '0'], { resistance: 1 })] }, analyses: [{ type: 'tran', timestep: 0.0001, stopTime: 0.016 }] } } } as SimulationRequestV1;

it.each(['V', 'I'] as const)('matches analytic repeating %s resistive waveforms and core at boundaries', async kind => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [repeat, delay] of [[0, 0], [0.002, 0], [0.002, 0.0003]] as const) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      input.input.document.circuit.components[0] = component(kind, `${kind}1`, kind === 'V' ? ['in', '0'] : ['0', 'in'], { waveform: 'pwl', points, repeat, delay }) as typeof input.input.document.circuit.components[number];
      const result = await engine.simulate(input, { requestId: 'repeat' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
      const a = result.data.analyses[0], core = (await simulateProtocolV1(input)).analyses[0];
      if (core?.type !== 'tran') throw new Error('core transient required');
      let maxAnalytic = 0, maxCore = 0, matched = 0;
      for (const [i, t] of a.timeS.entries()) {
        let u = Math.max(0, t - delay);
        if (u > 0.004) u = repeat + ((u - repeat) % (0.004 - repeat));
        const x = u / 0.001;
        const expected = x <= 1 ? x : x <= 2 ? 2 - x : x <= 3 ? x - 2 : 4 - x;
        maxAnalytic = Math.max(maxAnalytic, Math.abs(a.voltagesV.in![i]! - expected));
        const j = core.timeS.findIndex(v => Math.abs(v - t) < 1e-13);
        if (j >= 0) {
          matched++;
          for (const field of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(a[field])) maxCore = Math.max(maxCore, Math.abs(values[i]! - core[field][name]![j]!));
        }
      }
      expect(matched).toBe(a.timeS.length);
      expect(maxAnalytic).toBeLessThanOrEqual(1e-9);
      expect(maxCore).toBeLessThanOrEqual(1e-6);
      expect(a.timeS.at(-1)!).toBeGreaterThanOrEqual(delay + 0.004 + 3 * (0.004 - repeat));
      for (const corner of [delay + 0.004, delay + 0.004 + (0.004 - repeat), delay + 0.004 + 2 * (0.004 - repeat)]) expect(a.timeS.some(t => Math.abs(t - corner) < 1e-13)).toBe(true);
      process.stdout.write(`PWL repeat resistive ${JSON.stringify({ kind, repeat, delay, samples: a.timeS.length, matched, maxAnalytic, maxNormalizedCore: maxCore })}\n`);
    }
  } finally { await engine.close(); }
}, 30000);

it.each(['V', 'I'] as const)('matches core on repeated %s RC waveforms', async kind => {
  const input = structuredClone(request);
  if (input.input.format !== 'spice-ts') throw new Error('native required');
  input.input.document.circuit.nets = ['in', 'out'];
  const parts = kind === 'V' ? [component('R', 'R1', ['in', 'out'], { resistance: 1 }), component('C', 'C1', ['out', '0'], { capacitance: 0.001 })] : [component('R', 'R1', ['in', '0'], { resistance: 1 }), component('V', 'Vsense', ['in', 'out'], { dc: 0 }), component('C', 'C1', ['out', '0'], { capacitance: 0.001 })];
  input.input.document.circuit.components = [component(kind, `${kind}1`, kind === 'V' ? ['in', '0'] : ['0', 'in'], { waveform: 'pwl', points, repeat: 0.002, delay: 0.0003 }), ...parts] as typeof input.input.document.circuit.components;
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const result = await engine.simulate(input, { requestId: 'rc' });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const a = result.data.analyses[0], b = (await simulateProtocolV1(input)).analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    let max = 0, matched = 0;
    for (const [i, t] of a.timeS.entries()) {
      const j = b.timeS.findIndex(x => Math.abs(x - t) < 1e-13);
      if (j < 0) continue;
      matched++;
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(a[field])) max = Math.max(max, Math.abs(values[i]! - b[field][name]![j]!));
    }
    expect(matched).toBe(a.timeS.length);
    expect(max).toBeLessThanOrEqual(0.01);
    process.stdout.write(`PWL repeat RC ${JSON.stringify({ kind, samples: a.timeS.length, matched, maxNormalizedCore: max })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('validates repeat values and keeps omitted repeat and resource limits', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [repeat, code] of [['1', 'INVALID_CIRCUIT'], [null, 'INVALID_CIRCUIT'], [-1, 'INVALID_CIRCUIT'], [NaN, 'INVALID_REQUEST'], [Infinity, 'INVALID_REQUEST'], [0.004, 'UNSUPPORTED_FEATURE'], [1, 'UNSUPPORTED_FEATURE']] as const) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      input.input.document.circuit.components[0]!.params.repeat = repeat as number;
      for (const run of [engine.validate.bind(engine), engine.simulate.bind(engine)]) expect(await run(input, { requestId: 'invalid' }), String(repeat)).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
    }
    for (const [p, code] of [['0:0,1:1', 'UNSUPPORTED_FEATURE'], [Array.from({ length: 1025 }, () => ({ time: 0, value: 0 })), 'INVALID_CIRCUIT']] as const) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      input.input.document.circuit.components[0]!.params.points = p as typeof points;
      expect(await engine.validate(input, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code } });
    }
    const input = structuredClone(request);
    if (input.input.format !== 'spice-ts') throw new Error('native required');
    delete input.input.document.circuit.components[0]!.params.repeat;
    const result = await engine.simulate(input, { requestId: 'no-repeat' });
    if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
    expect(result.data.analyses[0].voltagesV.in!.at(-1)).toBe(0);
  } finally { await engine.close(); }
}, 30000);
