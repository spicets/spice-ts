import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as coreModule from '@spice-ts/core';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, nets: string[], params: Record<string, unknown>, model?: string) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params, ...(model ? { model } : {}) });
function fixture(kind: 'V' | 'I', reverse: boolean): SimulationRequestV1 {
  const scale = kind === 'V' ? 1 : 0.001;
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'junction', type: 'D', params: {} }], subcircuits: [],
    circuit: { nets: ['in', 'out'], components: [
      component(kind, `${kind}1`, kind === 'V' ? ['in', '0'] : ['0', 'in'], { waveform: 'pwl', points: [{ time: 0, value: -2 * scale }, { time: 0.0003, value: 2 * scale }, { time: 0.0007, value: -scale }, { time: 0.001, value: 2 * scale }] }),
      component('R', 'R1', ['in', 'out'], { resistance: 1000 }),
      ...(kind === 'I' ? [component('R', 'R2', ['in', '0'], { resistance: 1000 })] : []),
      component('R', 'RL', ['out', '0'], { resistance: 1000 }),
      ...(kind === 'V' ? [component('C', 'C1', ['out', '0'], { capacitance: 1e-8 })] : []),
      component('D', 'D1', reverse ? ['0', 'out'] : ['out', '0'], {}, 'junction'),
    ] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 0.001 }],
  } } } as SimulationRequestV1;
}
function coreFixture(kind: 'V' | 'I', reverse: boolean): SimulationRequestV1 {
  const s = kind === 'V' ? 1 : 0.001;
  const ports = (p: string, n: string) => [{ name: '0', net: p }, { name: '1', net: n }];
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'junction', type: 'D', params: {} }], subcircuits: [],
    circuit: { nets: ['in', 'out'], components: [
      { type: kind, id: `${kind}1`, name: `${kind}1`, ports: kind === 'V' ? ports('in', '0') : ports('0', 'in'), params: { waveform: 'pwl', points: [{ time: 0, value: -2 * s }, { time: 0.0003, value: 2 * s }, { time: 0.0007, value: -s }, { time: 0.001, value: 2 * s }] } },
      { type: 'R', id: 'R1', name: 'R1', ports: ports('in', 'out'), params: { resistance: 1000 } },
      ...(kind === 'I' ? [{ type: 'R', id: 'R2', name: 'R2', ports: ports('in', '0'), params: { resistance: 1000 } }] : []),
      { type: 'R', id: 'RL', name: 'RL', ports: ports('out', '0'), params: { resistance: 1000 } },
      ...(kind === 'V' ? [{ type: 'C', id: 'C1', name: 'C1', ports: ports('out', '0'), params: { capacitance: 1e-8 } }] : []),
      { type: 'D', id: 'D1', name: 'D1', ports: reverse ? ports('0', 'out') : ports('out', '0'), model: 'junction', params: {} },
    ] }, analyses: [{ type: 'tran', timestep: 1e-5, stopTime: 0.001 }],
  } } } as SimulationRequestV1;
}
function text(kind: 'V' | 'I', reverse: boolean): string {
  const values = kind === 'V' ? '-2 300u 2 700u -1 1m 2' : '-0.002 300u 0.002 700u -0.001 1m 0.002';
  return `${kind}1 ${kind === 'V' ? 'in 0' : '0 in'} PWL(0 ${values})\nR1 in out 1k\n${kind === 'I' ? 'R2 in 0 1k\n' : ''}RL out 0 1k\n${kind === 'V' ? 'C1 out 0 10n\n' : ''}D1 ${reverse ? '0 out' : 'out 0'} junction\n.model junction D\n.tran 10u 1m`;
}
it.each([['V', false], ['V', true], ['I', false], ['I', true]] as const)('native diode PWL %s reverse=%s matches core and text', async (kind, reverse) => {
  const input = fixture(kind, reverse), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    expect(engine.capabilities.numericWasm?.fallback).toBe('reject');
    const a = await engine.simulate(input, { requestId: 'native' });
    expect(a, JSON.stringify(a)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!a.ok) throw new Error(JSON.stringify(a));
    const b = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text(kind, reverse) } }, { requestId: 'text' });
    const c = await simulateProtocolV1(coreFixture(kind, reverse));
    if (!b.ok) throw new Error(JSON.stringify(b));
    const x = a.data.analyses[0], y = b.data.analyses[0], z = c.analyses[0];
    if (x?.type !== 'tran' || y?.type !== 'tran' || z?.type !== 'tran') throw new Error('transient required');
    expect(x.timeS.length).toBeGreaterThanOrEqual(12);
    const sample = (times: number[], values: number[], time: number) => {
      const i = times.findIndex(t => t >= time);
      if (i <= 0) throw new Error(`missing bracket ${time}`);
      const f = (time - times[i - 1]!) / (times[i]! - times[i - 1]!);
      return values[i - 1]! + f * (values[i]! - values[i - 1]!);
    };
    const stats = { text: { max: 0, sum: 0, n: 0 }, core: { max: 0, sum: 0, n: 0 } };
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(x[field]).sort()).toEqual(Object.keys(y[field]).sort());
      expect(Object.keys(x[field]).sort()).toEqual(Object.keys(z[field]).sort());
      for (const [name, values] of Object.entries(x[field])) {
        expect(values).toHaveLength(x.timeS.length);
        expect(values.every(Number.isFinite)).toBe(true);
        for (let i = 1; i <= 50; i++) {
          const time = i * 0.000019;
          const value = sample(x.timeS, values, time);
          for (const [label, ref] of [['text', y], ['core', z]] as const) {
            expect(ref[field][name]!.every(Number.isFinite)).toBe(true);
            const expected = sample(ref.timeS, ref[field][name]!, time);
            const error = Math.abs(value - expected) / Math.max(1e-6, Math.abs(expected));
            expect(error, `${label} ${field}.${name}[${i}]`).toBeLessThanOrEqual(0.01);
            stats[label].max = Math.max(stats[label].max, error); stats[label].sum += error * error; stats[label].n++;
          }
        }
      }
    }
    expect(Math.max(...x.voltagesV.out!)).toBeGreaterThan(0.3);
    expect(Math.min(...x.voltagesV.out!)).toBeLessThan(-0.3);
    const repeat = await engine.simulate(input, { requestId: 'native' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(repeat.data).toEqual(a.data); expect(input).toEqual(original);
    process.stdout.write(`diode PWL parity ${JSON.stringify({ kind, reverse, timestamps: 50, floor: 1e-6, text: { max: stats.text.max, rms: Math.sqrt(stats.text.sum / stats.text.n), samples: stats.text.n }, core: { max: stats.core.max, rms: Math.sqrt(stats.core.sum / stats.core.n), samples: stats.core.n } })}\n`);
  } finally { await engine.close(); }
}, 30000);

it('rejects malformed points and unsupported diode PWL options', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['missing', { points: undefined }], ['empty', { points: [] }],
      ['malformed', { points: [{ time: 0 }] }], ['nonfinite', { points: [{ time: 0, value: Infinity }] }],
      ['decreasing', { points: [{ time: 1, value: 0 }, { time: 0, value: 1 }] }],
      ['delay', { delay: 0.0001 }], ['repeat', { repeat: 0 }], ['string', { points: '0:0,1:1' }],
    ];
    for (const [label, change] of cases) {
      const input = fixture('V', false);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      Object.assign(input.input.document.circuit.components[0]!.params, change);
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: label });
        expect(result, `${label} ${method}: ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
      }
    }
  } finally { await engine.close(); }
}, 30000);

it('runs native compilation and WASM without netlist conversion or JS solver', async () => {
  const compile = vi.spyOn(Circuit.prototype, 'compile');
  const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected conversion'); });
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected core solve'); });
  const protocol = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected protocol solve'); });
  try {
    const input = fixture('V', false);
    expect(validateLinearOpWasmV1(input)).toMatchObject({ status: 'valid' });
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    expect((await simulateLinearOpWasmV1(input, bytes)).analyses[0]?.type).toBe('tran');
    expect(compile).toHaveBeenCalled(); expect(instantiate).toHaveBeenCalled();
    expect(conversion).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(protocol).not.toHaveBeenCalled();
  } finally { compile.mockRestore(); conversion.mockRestore(); instantiate.mockRestore(); fallback.mockRestore(); protocol.mockRestore(); }
});

it('preserves resource limits and cancellation', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = fixture('V', false);
    for (const limit of ['maxComponents', 'maxResultPoints', 'maxSerializedResultBytes'] as const) {
      const result = await engine.simulate({ ...input, options: { limits: { [limit]: 2 } } }, { requestId: 'limit' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit } } });
    }
    const pending = engine.simulate(input, { requestId: 'cancel-pwl' });
    expect(await engine.cancel('cancel-pwl')).toEqual({ requestId: 'cancel-pwl', status: 'cancelling' });
    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  } finally { await engine.close(); }
}, 30000);
