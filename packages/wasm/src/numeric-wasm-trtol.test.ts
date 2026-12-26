import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

// Self-authored RC fixture, MIT licensed.
const source = 'V1 in 0 PULSE(0 1 0 1u 1u 1m 2m)\nR1 in out 1k\nC1 out 0 1u\n.tran 10u 2m';
const component = (type: string, name: string, nets: string[], params: Record<string, string | number>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
const native: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { waveform: 'pulse', v1: 0, v2: 1, delay: 0, rise: 1e-6, fall: 1e-6, width: 0.001, period: 0.002 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 0.002 }] } } };
const text: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice', source } };
const smoothText: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 SIN(0 1 1k)\nR1 in out 1k\nC1 out 0 1u\n.tran 50u 3m' } };
const smoothNative: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { waveform: 'sin', offset: 0, amplitude: 1, frequency: 1000 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-6 })] }, analyses: [{ type: 'tran', timestep: 5e-5, stopTime: 0.003 }] } } };

it.each([['text', text], ['native', native]])('accepts explicit LTE tolerance for %s RC transient', async (_format, base) => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const trtol of [1, 7]) {
      const input = { ...base, options: { trtol } };
      expect(await engine.validate(input, { requestId: 'validate' })).toMatchObject({ ok: true });
      const result = await engine.simulate(input, { requestId: 'simulate' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
      expect(result.data.analyses[0].voltagesV.out!.length).toBeGreaterThan(1);
      expect(result.data.analyses[0].voltagesV.out!.every(Number.isFinite)).toBe(true);
    }
  } finally { await engine.close(); }
});

it.each([['text', text, false], ['native', native, false], ['smooth text', smoothText, true], ['smooth native', smoothNative, true]])('matches core and analytic RC for %s', async (format, base, smooth) => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  const grids: number[][] = [];
  const analyticMax: number[] = [];
  try {
    for (const trtol of [1, 7]) {
      const input = { ...base, options: { trtol } };
      const result = await engine.simulate(input, { requestId: 'compare' });
      const core = await simulateProtocolV1(input);
      if (!result.ok || result.data.analyses[0]?.type !== 'tran' || core.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
      const a = result.data.analyses[0], b = core.analyses[0];
      const values = a.voltagesV.out!, oracle = b.voltagesV.out!;
      const scale = Math.max(1e-12, ...oracle.map(Math.abs));
      let matched = 0, max = 0, squared = 0, analytic = 0, analyticSquared = 0;
      for (let i = 0; i < a.timeS.length; i++) {
        const t = a.timeS[i]!;
        const w = 2 * Math.PI * 1000, wtau = w * 0.001;
        const response = (x: number) => x > 0 ? x - 0.001 * -Math.expm1(-x / 0.001) : 0;
        const expected = smooth
          ? (Math.sin(w * t) - wtau * Math.cos(w * t) + wtau * Math.exp(-t / 0.001)) / (1 + wtau * wtau)
          : (response(t) - response(t - 1e-6) - response(t - 0.001001) + response(t - 0.001002)) / 1e-6;
        const error = Math.abs(values[i]! - expected);
        analytic = Math.max(analytic, error); analyticSquared += error * error;
        const j = b.timeS.findIndex(time => Math.abs(time - t) < 1e-14);
        if (j < 0) continue;
        const normalized = Math.abs(values[i]! - oracle[j]!) / scale;
        max = Math.max(max, normalized); squared += normalized * normalized; matched++;
      }
      console.log('trtol evidence', JSON.stringify({ format, trtol, wasmPoints: a.timeS.length, corePoints: b.timeS.length, matched, coreMaxNormalized: max, coreRmsNormalized: Math.sqrt(squared / matched), analyticMaxAbs: analytic, analyticRmsAbs: Math.sqrt(analyticSquared / a.timeS.length) }));
      expect(matched).toBeGreaterThan(1);
      expect(max).toBeLessThanOrEqual(0.01);
      grids.push(a.timeS); analyticMax.push(analytic);
    }
    expect(grids[0]).not.toEqual(grids[1]);
    if (smooth) expect(analyticMax[0]!).toBeLessThanOrEqual(analyticMax[1]!);
  } finally { await engine.close(); }
});

it.each([text, native])('requires the WASM solver for explicit tolerance', async base => {
  const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
  const real = await WebAssembly.instantiate(bytes);
  let solves = 0;
  const instantiate = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async () => ({
    module: real.module,
    instance: { exports: { ...real.instance.exports, solve_f64: () => { solves++; return 1; } } },
  })) as unknown as typeof WebAssembly.instantiate);
  try {
    await expect(simulateLinearOpWasmV1({ ...base, options: { trtol: 1 } }, bytes)).rejects.toThrow();
    expect(solves).toBeGreaterThan(0);
  } finally { instantiate.mockRestore(); }
});

it('preserves selection, start time, and maximum timestep on adaptive requests', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const n = structuredClone(native);
    if (n.input.format !== 'spice-ts') throw new Error('native required');
    Object.assign(n.input.document.analyses[0]!, { startTime: 0.0001, maxTimestep: 2e-6 });
    const t: SimulationRequestV1 = { ...text, input: { format: 'spice', source: source.replace('.tran 10u 2m', '.tran 10u 2m 100u 2u') } };
    for (const base of [t, n]) {
      const result = await engine.simulate({ ...base, outputs: ['v(out)'], options: { trtol: 1 } }, { requestId: 'selection' });
      if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
      const tran = result.data.analyses[0];
      if (base.input.format === 'spice-ts') {
        expect(Object.keys(tran.voltagesV)).toEqual(['out']);
        expect(Object.keys(tran.currentsA)).toEqual([]);
      } else expect(Object.keys(tran.voltagesV)).toEqual(['in', 'out']);
      expect(tran.timeS[0]!).toBeGreaterThanOrEqual(0.0001);
      for (let i = 1; i < tran.timeS.length; i++) expect(tran.timeS[i]! - tran.timeS[i - 1]!).toBeLessThanOrEqual(2.000001e-6);
    }
  } finally { await engine.close(); }
});

it('rejects invalid tolerances and malformed options before execution', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    for (const base of [text, native]) {
      for (const trtol of [0, -1, NaN, Infinity, '1']) {
        const input = { ...base, options: { trtol } } as SimulationRequestV1;
        for (const response of [await engine.validate(input, { requestId: 'invalid' }), await engine.simulate(input, { requestId: 'invalid' })]) {
          expect(response, `${String(trtol)} ${JSON.stringify(response)}`).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
        }
      }
      const limited = { ...base, options: { trtol: 1, limits: { maxResultPoints: 2 } } };
      expect(await engine.simulate(limited, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxResultPoints', configured: 2, observed: 3 } } });
    }
  } finally { await engine.close(); }
});

it('rejects trtol outside passive transient and unrelated native options', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const inputs: SimulationRequestV1[] = [
      { apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 1\nR1 in 0 1k\n.op' }, options: { trtol: 1 } },
      { apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 1\nR1 in 0 1k\n.dc V1 0 1 0.1' }, options: { trtol: 1 } },
      { apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 AC 1\nR1 in 0 1k\n.ac lin 2 1 10' }, options: { trtol: 1 } },
      { ...native, options: { trtol: 1, gmin: 1e-12 } },
    ];
    for (const type of ['op', 'dc', 'ac'] as const) {
      const n = structuredClone(native);
      if (n.input.format !== 'spice-ts') throw new Error('native required');
      n.input.document.analyses = [type === 'op' ? { type } : type === 'dc' ? { type, source: 'V1', start: 0, stop: 1, step: 0.1 } : { type, variation: 'lin', points: 2, startFreq: 1, stopFreq: 10 }];
      inputs.push({ ...n, options: { trtol: 1 } });
    }
    for (const [type, modelType, ports] of [['D', 'D', ['out', '0']], ['Q', 'NPN', ['out', 'in', '0']], ['J', 'NJF', ['out', 'in', '0']]] as const) {
      const n = structuredClone(native);
      if (n.input.format !== 'spice-ts') throw new Error('native required');
      n.input.document.models.push({ name: 'model1', type: modelType, params: {} });
      n.input.document.circuit.components.push({ ...component(type, `${type}1`, [...ports], {}), model: 'model1' });
      inputs.push({ ...n, options: { trtol: 1 } });
    }
    for (const input of inputs) expect(await engine.validate(input, { requestId: 'unsupported' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
  } finally { await engine.close(); }
});
