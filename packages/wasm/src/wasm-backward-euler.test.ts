import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const rc = 'V1 in 0 PULSE(0 1 0 1u 1u 1m 2m)\nR1 in out 1k\nC1 out 0 1u\n.tran 10u 100u';
const rlc = 'V1 in 0 PULSE(0 1 0 1u 1u 1m 2m)\nR1 in out 100\nL1 out mid 1m\nC1 mid 0 1u\n.tran 10u 100u';
const request = (source: string): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source }, options: { integrationMethod: 'euler' } });
const component = (type: string, name: string, nets: string[], params: Record<string, string | number>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
const native: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { waveform: 'pulse', v1: 0, v2: 1, delay: 0, rise: 1e-6, fall: 1e-6, width: 0.001, period: 0.002 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 1e-4 }] } }, options: { integrationMethod: 'euler' } };

it.each([['RC', rc], ['RLC', rlc]])('validates and simulates %s with backward Euler', async (_name, source) => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = request(source);
    expect(await engine.validate(input, { requestId: 'validation' })).toMatchObject({ ok: true });
    expect(await engine.simulate(input, { requestId: 'simulation' })).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
  } finally { await engine.close(); }
});

it('follows the discrete RC recurrence in text and native requests', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const input of [request(rc), native]) {
      expect(await engine.validate(input, { requestId: 'validate' })).toMatchObject({ ok: true });
      const result = await engine.simulate(input, { requestId: 'rc' });
      if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
      const a = result.data.analyses[0];
      let maxAbs = 0, squared = 0, maxRelative = 0, squaredRelative = 0;
      expect(a.timeS.length).toBeGreaterThan(1);
      for (let i = 1; i < a.timeS.length; i++) {
        const h = a.timeS[i]! - a.timeS[i - 1]!;
        const expected = (a.voltagesV.out![i - 1]! + h / 0.001 * a.voltagesV.in![i]!) / (1 + h / 0.001);
        const error = Math.abs(a.voltagesV.out![i]! - expected);
        const relative = error / Math.max(1e-12, Math.abs(expected));
        maxAbs = Math.max(maxAbs, error); squared += error * error;
        maxRelative = Math.max(maxRelative, relative); squaredRelative += relative * relative;
        expect(error).toBeLessThanOrEqual(Math.max(1e-12, 1e-8 * Math.abs(expected)));
      }
      const count = a.timeS.length - 1;
      console.log('Euler RC recurrence', JSON.stringify({ format: input.input.format, points: count, maxAbs, rmsAbs: Math.sqrt(squared / count), maxRelative, rmsRelative: Math.sqrt(squaredRelative / count) }));
    }
  } finally { await engine.close(); }
});

it('enforces the backend point cap on adaptive Euler transients', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm', maxPoints: 10000 });
  try {
    const input = request('V1 in 0 1\nR1 in out 1k\nC1 out 0 1u\n.tran 1u 5m');
    input.options!.maxTimestep = 1e-6;
    expect(await engine.simulate(input, { requestId: 'cap' })).toMatchObject({
      ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxResultPoints', configured: 4096, observed: 4097 } },
    });
  } finally { await engine.close(); }
});

it('decays stored energy in an unforced RLC response after the pulse', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = request('V1 in 0 PULSE(0 1 0 1u 1u 10u 1m)\nR1 in out 10\nL1 out mid 1m\nC1 mid 0 1u\n.tran 1u 200u');
    const result = await engine.simulate(input, { requestId: 'energy' });
    if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
    const a = result.data.analyses[0];
    const energy = a.timeS.map((_, i) => 0.5e-6 * a.voltagesV.mid![i]! ** 2 + 0.5e-3 * a.currentsA.L1![i]! ** 2);
    expect(energy.every(Number.isFinite)).toBe(true);
    const start = a.timeS.findIndex(t => t >= 12e-6);
    expect(energy[start]!).toBeGreaterThan(0);
    for (let i = start + 1; i < energy.length; i++) expect(energy[i]!).toBeLessThanOrEqual(energy[i - 1]! + 1e-20);
    expect(energy.at(-1)!).toBeLessThan(energy[start]!);
  } finally { await engine.close(); }
});

it('preserves default trapezoidal behavior and rejects unsupported methods', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const base = request(rc); delete base.options;
    const explicit = { ...base, options: { integrationMethod: 'trapezoidal' as const } };
    const a = await engine.simulate(base, { requestId: 'default' });
    const b = await engine.simulate(explicit, { requestId: 'trap' });
    if (!a.ok || !b.ok) throw new Error(JSON.stringify({ a, b }));
    expect(a.data).toEqual(b.data);
    for (const input of [request(rc), structuredClone(native)]) {
      Object.assign(input.options!, { integrationMethod: 'gear2' });
      for (const result of [await engine.validate(input, { requestId: 'bad' }), await engine.simulate(input, { requestId: 'bad' })]) expect(result).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
    }
  } finally { await engine.close(); }
});

it('reports core Euler parity and unmatched scheduling points', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = request(rc);
    const result = await engine.simulate(input, { requestId: 'parity' });
    const core = await simulateProtocolV1(input);
    if (!result.ok || result.data.analyses[0]?.type !== 'tran' || core.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
    const a = result.data.analyses[0], b = core.analyses[0];
    let matched = 0, max = 0, squared = 0, maxRelative = 0, squaredRelative = 0, count = 0;
    const errors: { error: number; expected: number; name: string }[] = [];
    for (let i = 0; i < a.timeS.length; i++) {
      const j = b.timeS.findIndex(t => Math.abs(t - a.timeS[i]!) <= 1e-14);
      if (j < 0) continue;
      matched++;
      for (const [name, values] of Object.entries(a.voltagesV)) {
        const expected = b.voltagesV[name]![j]!;
        const error = Math.abs(values[i]! - expected);
        const relative = error / Math.max(1e-12, Math.abs(expected));
        max = Math.max(max, error); squared += error * error;
        maxRelative = Math.max(maxRelative, relative); squaredRelative += relative * relative; count++;
        errors.push({ error, expected, name: `${name}[${i}]` });
      }
    }
    console.log('Euler core parity', JSON.stringify({ wasmPoints: a.timeS.length, corePoints: b.timeS.length, matched, wasmUnmatched: a.timeS.length - matched, coreUnmatched: b.timeS.length - matched, maxAbs: max, rmsAbs: Math.sqrt(squared / count), maxRelative, rmsRelative: Math.sqrt(squaredRelative / count) }));
    for (const { error, expected, name } of errors) expect(error, name).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
    expect(matched).toBeGreaterThan(1);
  } finally { await engine.close(); }
});
