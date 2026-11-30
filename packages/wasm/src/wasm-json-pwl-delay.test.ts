import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, nets: string[], params: Record<string, unknown>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
const points = [{ time: 0, value: -0.25 }, { time: 0.0003, value: 1 }, { time: 0.0007, value: -0.5 }, { time: 0.001, value: 0.75 }];
const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in'], components: [component('V', 'V1', ['in', '0'], { waveform: 'pwl', delay: 0.0004, points }), component('R', 'R1', ['in', '0'], { resistance: 1000 })] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 0.002 }] } } } as SimulationRequestV1;

it('executes delayed native PWL and matches an independent resistive ramp formula', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const result = await engine.simulate(request, { requestId: 'delayed-pwl' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
    const a = result.data.analyses[0];
    let maxError = 0;
    for (const [i, t] of a.timeS.entries()) {
      const u = t - 0.0004;
      const expected = u <= 0 ? -0.25 : u < 0.0003 ? -0.25 + u * 1.25 / 0.0003 : u < 0.0007 ? 1 - (u - 0.0003) * 1.5 / 0.0004 : u < 0.001 ? -0.5 + (u - 0.0007) * 1.25 / 0.0003 : 0.75;
      maxError = Math.max(maxError, Math.abs(a.voltagesV.in![i]! - expected));
    }
    expect(maxError).toBeLessThanOrEqual(1e-12);
    for (const corner of [0.0004, 0.0007, 0.0011, 0.0014]) expect(a.timeS.some(t => Math.abs(t - corner) < 1e-15)).toBe(true);
    expect(a.timeS.at(-1)!).toBeGreaterThan(0.0014);
    process.stdout.write(`PWL delay analytic ${JSON.stringify({ samples: a.timeS.length, maxError })}\n`);
  } finally { await engine.close(); }
}, 30_000);

it.each(['V', 'I'] as const)('matches core-native and text-WASM for delayed %s RC', async kind => {
  const input = structuredClone(request);
  if (input.input.format !== 'spice-ts') throw new Error('native required');
  const ports = kind === 'V' ? ['in', '0'] : ['0', 'in'];
  const parts = kind === 'V' ? [component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })] : [component('R', 'R1', ['in', '0'], { resistance: 1 }), component('V', 'Vsense', ['in', 'out'], { dc: 0 }), component('C', 'C1', ['out', '0'], { capacitance: 0.001 })];
  input.input.document.circuit.nets = ['in', 'out'];
  input.input.document.circuit.components = [component(kind, `${kind}1`, ports, { waveform: 'pwl', points, delay: 0.0004 }), ...parts] as typeof input.input.document.circuit.components;
  // Text-WASM currently rejects TD=. Explicit shifted points describe the same waveform.
  const deck = `${kind}1 ${ports.join(' ')} PWL(0 -0.25 0.0004 -0.25 0.0007 1 0.0011 -0.5 0.0014 0.75)\n${kind === 'V' ? 'R1 in out 1000\nC1 out 0 1u' : 'R1 in 0 1\nVsense in out 0\nC1 out 0 1m'}\n.tran 10u 2m`;
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const native = await engine.simulate(input, { requestId: 'native' });
    const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: deck } }, { requestId: 'text' });
    const core = await simulateProtocolV1(input);
    if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
    expect(native.metadata.backend).toBe('spice-ts-wasm');
    expect(text.metadata.backend).toBe('spice-ts-wasm');
    const a = native.data.analyses[0], b = text.data.analyses[0], c = core.analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran' || c?.type !== 'tran') throw new Error('transient required');
    const stats: Record<string, { max: number; sumSquares: number; count: number }> = {};
    for (const [label, ref] of [['text', b], ['core', c]] as const) {
      let matched = 0;
      for (const [i, t] of a.timeS.entries()) {
        const j = ref.timeS.findIndex(x => Math.abs(x - t) < 1e-13);
        if (j < 0) continue;
        matched++;
        for (const field of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(a[field])) {
          const key = `${label}-${field}`;
          const s = stats[key] ??= { max: 0, sumSquares: 0, count: 0 };
          const error = Math.abs(values[i]! - ref[field][name]![j]!);
          s.max = Math.max(s.max, error); s.sumSquares += error * error; s.count++;
          expect(error, `${kind} ${key} ${name} at ${t}`).toBeLessThanOrEqual(1e-8);
        }
      }
      expect(matched).toBe(a.timeS.length);
      expect(ref.timeS).toHaveLength(a.timeS.length);
    }
    const metrics = Object.fromEntries(Object.entries(stats).map(([key, s]) => [key, { max: s.max, rms: Math.sqrt(s.sumSquares / s.count), count: s.count }]));
    process.stdout.write(`PWL delay parity ${JSON.stringify({ kind, samples: a.timeS.length, metrics })}\n`);
  } finally { await engine.close(); }
}, 30_000);

it('validates delay and preserves unsupported PWL options', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const [delay, code] of [[-1, 'INVALID_CIRCUIT'], ['1', 'INVALID_CIRCUIT'], [null, 'INVALID_CIRCUIT'], [NaN, 'INVALID_REQUEST'], [Infinity, 'INVALID_REQUEST']] as const) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      input.input.document.circuit.components[0]!.params.delay = delay as number;
      for (const run of [engine.validate.bind(engine), engine.simulate.bind(engine)]) {
        expect(await run(input, { requestId: 'invalid-delay' }), String(delay)).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
      }
    }
    const validResults: number[][] = [];
    for (const delay of [undefined, 0, 1]) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      if (delay === undefined) delete input.input.document.circuit.components[0]!.params.delay;
      else input.input.document.circuit.components[0]!.params.delay = delay;
      const result = await engine.simulate(input, { requestId: 'valid-delay' });
      expect(result).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error('transient required');
      validResults.push(result.data.analyses[0].voltagesV.in!);
      if (delay === 1) expect(result.data.analyses[0].voltagesV.in!.every(v => v === -0.25)).toBe(true);
    }
    expect(validResults[0]).toEqual(validResults[1]);
    for (const [params, code] of [[{ repeat: 1 }, 'UNSUPPORTED_FEATURE'], [{ points: '0:0,1:1' }, 'UNSUPPORTED_FEATURE'], [{ v1: 1 }, 'UNSUPPORTED_FEATURE'], [{ dc: 1 }, 'UNSUPPORTED_FEATURE']] as const) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      Object.assign(input.input.document.circuit.components[0]!.params, params);
      for (const run of [engine.validate.bind(engine), engine.simulate.bind(engine)]) expect(await run(input, { requestId: 'invalid-fields' })).toMatchObject({ ok: false, error: { code, phase: 'validation' } });
    }
    for (const ports of [[{ name: '0', net: 'missing' }, { name: '1', net: '0' }], [{ name: '0', net: 'in' }], [{ name: '0', net: 'in' }, { name: '0', net: '0' }]]) {
      const input = structuredClone(request);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      input.input.document.circuit.components[0]!.ports = ports;
      for (const run of [engine.validate.bind(engine), engine.simulate.bind(engine)]) expect(await run(input, { requestId: 'invalid-ports' })).toMatchObject({ ok: false, error: { code: 'INVALID_CIRCUIT', phase: 'validation' } });
    }
  } finally { await engine.close(); }
}, 30_000);
