import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulateProtocolV1 } from '@spice-ts/core';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

// Self-authored RC fixture, MIT licensed.
const component = (type: string, name: string, nets: string[], params: Record<string, string | number>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
const native: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { waveform: 'pulse', v1: 0, v2: 1, delay: 0, rise: 1e-6, fall: 1e-6, width: 0.001, period: 0.002 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 0.001 }] } } };
const controls = { reltol: 1e-5, abstol: 1e-14, vntol: 1e-8 };
const text: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 PULSE(0 1 0 1u 1u 1m 2m)\nR1 in out 1k\nC1 out 0 1u\n.tran 10u 1m' } };

const spy = vi.hoisted(() => ({ calls: [] as unknown[], stop: false }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, createTransientSim: (...args: Parameters<typeof core.createTransientSim>) => {
    spy.calls.push(args[1]);
    if (spy.stop) throw new Error('captured zero controls');
    return core.createTransientSim(...args);
  } };
});

it('validates and simulates native passive RC with explicit tolerances', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const request = { ...native, options: controls };
    const validation = await engine.validate(request, { requestId: 'validate' });
    const simulation = await engine.simulate(request, { requestId: 'simulate' });
    expect(validation, JSON.stringify(validation)).toMatchObject({ ok: true });
    expect(simulation, JSON.stringify(simulation)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
  } finally { await engine.close(); }
});

it.each([text, native])('forwards every control to the WASM-backed adaptive driver', async base => {
  const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
  const real = await WebAssembly.instantiate(bytes);
  let solves = 0;
  const instantiate = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async () => ({
    module: real.module,
    instance: { exports: { ...real.instance.exports, solve_f64: (...args: number[]) => {
      solves++;
      return (real.instance.exports.solve_f64 as (...args: number[]) => number)(...args);
    } } },
  })) as unknown as typeof WebAssembly.instantiate);
  try {
    spy.calls.length = 0;
    await simulateLinearOpWasmV1({ ...base, options: controls }, bytes);
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0]).toMatchObject(controls);
    expect(solves).toBeGreaterThan(0);
  } finally { instantiate.mockRestore(); }
});

it.each([text, native])('forwards zero controls without substituting defaults', async base => {
  const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
  spy.calls.length = 0;
  spy.stop = true;
  try {
    await expect(simulateLinearOpWasmV1({ ...base, options: { reltol: 0, abstol: 0, vntol: 0 } }, bytes)).rejects.toThrow('captured zero controls');
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0]).toMatchObject({ reltol: 0, abstol: 0, vntol: 0 });
  } finally { spy.stop = false; }
});

it.each([text, native])('keeps omitted-control traces identical to empty options', async base => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const omitted = await engine.simulate(base, { requestId: 'omitted' });
    const empty = await engine.simulate({ ...base, options: {} }, { requestId: 'empty' });
    if (!omitted.ok || !empty.ok) throw new Error(JSON.stringify({ omitted, empty }));
    expect(omitted.data.analyses).toEqual(empty.data.analyses);
  } finally { await engine.close(); }
});

it.each([text, native])('compares RC waveform with same-core controls and analytic charging', async base => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const options of [undefined, controls]) {
      const input = { ...base, options };
      const result = await engine.simulate(input, { requestId: 'rc' });
      const core = await simulateProtocolV1(input);
      if (!result.ok || result.data.analyses[0]?.type !== 'tran' || core.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
      const a = result.data.analyses[0], b = core.analyses[0];
      let matched = 0, max = 0, squared = 0, analyticMax = 0, analyticSquared = 0;
      expect(a.timeS.length).toBeGreaterThan(1);
      expect(a.timeS.every(Number.isFinite)).toBe(true);
      expect(b.timeS.length).toBeGreaterThan(1);
      expect(b.timeS.every(Number.isFinite)).toBe(true);
      for (let i = 0; i < a.timeS.length; i++) {
        const t = a.timeS[i]!, value = a.voltagesV.out![i]!;
        expect(Number.isFinite(value)).toBe(true);
        const response = (x: number) => x > 0 ? x - 0.001 * -Math.expm1(-x / 0.001) : 0;
        const exact = (response(t) - response(t - 1e-6)) / 1e-6;
        const error = Math.abs(value - exact);
        analyticMax = Math.max(analyticMax, error); analyticSquared += error * error;
        const j = b.timeS.findIndex(time => Math.abs(time - t) < 1e-14);
        if (j < 0) continue;
        for (const field of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(a[field])) {
          const expected = b[field][name]![j]!;
          const normalized = Math.abs(values[i]! - expected) / Math.max(1e-10, Math.abs(expected));
          max = Math.max(max, normalized); squared += normalized * normalized; matched++;
        }
      }
      console.log('RC tolerance evidence', JSON.stringify({ format: base.input.format, options, points: a.timeS.length, corePoints: b.timeS.length, matched, max, rms: Math.sqrt(squared / matched), analyticMax, analyticRms: Math.sqrt(analyticSquared / a.timeS.length) }));
      if (options) { expect(matched).toBeGreaterThan(1); expect(max).toBeLessThanOrEqual(1e-6); }
    }
  } finally { await engine.close(); }
});

it.each(['spice', 'spice-ts'] as const)('compares passive RLC decay against same-core %s', async format => {
  const base = structuredClone(format === 'spice' ? text : native);
  if (base.input.format === 'spice') base.input.source = 'V1 in 0 PULSE(0 1 0 1u 1u 100u 2m)\nR1 in mid 100\nL1 mid out 10m\nC1 out 0 1u\n.tran 10u 1m';
  else if (base.input.format === 'spice-ts') {
    base.input.document.circuit.nets = ['in', 'mid', 'out'];
    base.input.document.circuit.components = [component('V', 'V1', ['in', '0'], { waveform: 'pulse', v1: 0, v2: 1, delay: 0, rise: 1e-6, fall: 1e-6, width: 0.0001, period: 0.002 }), component('R', 'R1', ['in', 'mid'], { resistance: 100 }), component('L', 'L1', ['mid', 'out'], { inductance: 0.01 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })];
  }
  const input = { ...base, options: controls };
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const result = await engine.simulate(input, { requestId: 'rlc' });
    const core = await simulateProtocolV1(input);
    if (!result.ok || result.data.analyses[0]?.type !== 'tran' || core.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
    const a = result.data.analyses[0], b = core.analyses[0];
    let matched = 0, max = 0, squared = 0;
    expect(a.timeS.length).toBeGreaterThan(1);
    expect(a.timeS.every(Number.isFinite)).toBe(true);
    expect(b.timeS.length).toBeGreaterThan(1);
    expect(b.timeS.every(Number.isFinite)).toBe(true);
    a.timeS.forEach((time, i) => {
      const j = b.timeS.findIndex(t => Math.abs(t - time) < 1e-14);
      if (j < 0) return;
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(a[field])) {
        const value = values[i]!, expected = b[field][name]![j]!;
        expect(Number.isFinite(value) && Number.isFinite(expected)).toBe(true);
        const normalized = Math.abs(value - expected) / Math.max(1e-10, Math.abs(expected));
        max = Math.max(max, normalized); squared += normalized * normalized; matched++;
      }
    });
    console.log('RLC tolerance evidence', JSON.stringify({ format, points: a.timeS.length, corePoints: b.timeS.length, matched, max, rms: Math.sqrt(squared / matched) }));
    expect(matched).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(1e-6);
  } finally { await engine.close(); }
});

it('rejects invalid tolerances while preserving zero in the public schema', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const base of [text, native]) for (const key of ['reltol', 'abstol', 'vntol']) {
      for (const value of [-1, NaN, Infinity, -Infinity]) {
        const input = { ...base, options: { [key]: value } };
        for (const result of [await engine.validate(input, { requestId: 'invalid' }), await engine.simulate(input, { requestId: 'invalid' })]) {
          expect(result, `${base.input.format} ${key} ${String(value)}`).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
        }
      }
      expect(await engine.validate({ ...base, options: { [key]: 0 } }, { requestId: 'zero' })).toMatchObject({ ok: true });
    }
    const unknown = { ...native, options: { bogus: 1 } } as SimulationRequestV1;
    expect((await engine.validate(unknown, { requestId: 'unknown' })).ok).toBe(false);
    const nonlinear = structuredClone(native);
    if (nonlinear.input.format !== 'spice-ts') throw new Error('native required');
    nonlinear.input.document.models.push({ name: 'dmod', type: 'D', params: {} });
    nonlinear.input.document.circuit.components.push({ ...component('D', 'D1', ['out', '0'], {}), model: 'dmod' });
    expect(await engine.validate({ ...nonlinear, options: controls }, { requestId: 'nonlinear' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
  } finally { await engine.close(); }
});
