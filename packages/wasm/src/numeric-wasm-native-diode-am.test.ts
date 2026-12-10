import { expect, it, vi } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { readFileSync } from 'node:fs';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const spies = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock('@spice-ts/core', async importOriginal => {
  const core = await importOriginal<typeof import('@spice-ts/core')>();
  return { ...core, parseTitleless: (...args: Parameters<typeof core.parseTitleless>) => { spies.parse(); return core.parseTitleless(...args); } };
});

const component = (type: string, name: string, nets: string[], params: Record<string, unknown>, model?: string) => ({ type, id: name, name, ports: nets.map((net, i) => ({ name: String(i), net })), params, ...(model ? { model } : {}) });
function fixture(kind: 'V' | 'I'): SimulationRequestV1 {
  const scale = kind === 'V' ? 1 : 0.001;
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'junction', type: 'D', params: {} }], subcircuits: [],
    circuit: { nets: ['in', 'out', ...(kind === 'I' ? ['feed'] : [])], components: [
      component(kind, `${kind}1`, kind === 'V' ? ['in', '0'] : ['0', 'feed'], { waveform: 'am', offset: 1.5 * scale, carrierAmplitude: 0.5 * scale, modulationAmplitude: 0.2 * scale, modulationFrequency: 1000, carrierFrequency: 10000, delay: 0.0000482, modulationPhase: 30, carrierPhase: 45 }),
      ...(kind === 'I' ? [component('V', 'VSENSE', ['feed', 'in'], { dc: 0 }), component('R', 'R2', ['in', '0'], { resistance: 1000 })] : []),
      component('R', 'R1', ['in', 'out'], { resistance: 1000 }),
      component('R', 'RL', ['out', '0'], { resistance: 1000 }),
      component('D', 'D1', ['out', '0'], {}, 'junction'),
    ] }, analyses: [{ type: 'tran', timestep: 0.0000025, maxTimestep: 0.0000025, stopTime: 0.001 }],
  } } } as SimulationRequestV1;
}
function text(kind: 'V' | 'I'): string {
  const values = kind === 'V' ? '1.5 0.5 0.2' : '0.0015 0.0005 0.0002';
  return `${kind}1 ${kind === 'V' ? 'in 0' : '0 feed'} AM(${values} 1000 10000 48.2u 30 45)\n${kind === 'I' ? 'VSENSE feed in 0\nR2 in 0 1k\n' : ''}R1 in out 1k\nRL out 0 1k\nD1 out 0 junction\n.model junction D\n.tran 2.5u 1m 0 2.5u`;
}

it.each(['V', 'I'] as const)('native diode AM %s matches independent core text and analytic drive', async kind => {
  const input = fixture(kind), original = structuredClone(input);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    spies.parse.mockClear();
    const result = await engine.simulate(input, { requestId: 'am' });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const repeat = await engine.simulate(input, { requestId: 'am' });
    if (!repeat.ok) throw new Error(JSON.stringify(repeat));
    expect(repeat.data).toEqual(result.data); expect(input).toEqual(original);
    spies.parse.mockClear();
    expect(validateLinearOpWasmV1(input).status).toBe('valid');
    expect(await simulateLinearOpWasmV1(input, readFileSync(new URL('../native/dense-solver.wasm', import.meta.url)))).toEqual(result.data);
    expect(spies.parse).not.toHaveBeenCalled();
    const a = result.data.analyses[0], b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: text(kind) } })).analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran') throw new Error('transient required');
    expect(a.timeS).toHaveLength(b.timeS.length);
    const errors = { voltage: 0, current: 0, time: 0, analytic: 0 };
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      for (const [name, values] of Object.entries(a[field])) {
        const reference = b[field][name]!;
        expect(values).toHaveLength(reference.length);
        const peak = Math.max(field === 'voltagesV' ? 1e-6 : 1e-9, ...reference.map(Math.abs));
        const normalized = values.map((value, i) => Math.abs(value - reference[i]!) / peak);
        expect(Math.max(...normalized), `${field}.${name}`).toBeLessThanOrEqual(0.01);
        expect(Math.sqrt(normalized.reduce((sum, e) => sum + e * e, 0) / normalized.length)).toBeLessThanOrEqual(0.01);
        for (const [i, value] of values.entries()) {
          const key = field === 'voltagesV' ? 'voltage' : 'current';
          errors[key] = Math.max(errors[key], Math.abs(value - reference[i]!));
        }
      }
    }
    const samples = kind === 'V' ? a.voltagesV.in! : a.currentsA.VSENSE!;
    let before = 0, at = 0, after = 0;
    for (const [i, t] of a.timeS.entries()) {
      errors.time = Math.max(errors.time, Math.abs(t - b.timeS[i]!));
      if (i === 0) continue;
      const dt = t - 0.0000482;
      const expected = dt <= 0 ? 0 : (kind === 'V' ? 1 : 0.001) * (1.5 + (0.5 + 0.2 * Math.sin(2 * Math.PI * 1000 * dt + Math.PI / 6)) * Math.sin(2 * Math.PI * 10000 * dt + Math.PI / 4));
      if (Math.abs(dt) < 1e-15) at++; else if (dt < 0) before++; else after++;
      errors.analytic = Math.max(errors.analytic, Math.abs(samples[i]! - expected));
    }
    expect(before).toBeGreaterThan(0); expect(at).toBeGreaterThan(0); expect(after).toBeGreaterThan(0);
    expect(errors.time).toBeLessThanOrEqual(1e-15);
    expect(errors.analytic).toBeLessThanOrEqual(kind === 'V' ? 1e-9 : 1e-12);
    expect(Math.max(...a.voltagesV.out!)).toBeGreaterThan(0.3);
    const diodeCurrents = a.voltagesV.out!.map((out, i) => (a.voltagesV.in![i]! - 2 * out) / 1000);
    expect(Math.max(...diodeCurrents)).toBeGreaterThan(1e-5);
    process.stdout.write(`diode AM ${JSON.stringify({ kind, samples: a.timeS.length, errors })}\n`);
  } finally { await engine.close(); }
}, 30000);

it.each(['V', 'I'] as const)('rejects malformed AM %s and preserves bounds', async kind => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const cases: Array<[string, number | string | undefined]> = [];
    for (const field of ['offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc']) {
      for (const value of ['bad', NaN, Infinity]) cases.push([field, value]);
    }
    for (const field of ['offset', 'carrierAmplitude']) cases.push([field, undefined]);
    for (const field of ['carrierFrequency', 'modulationFrequency', 'delay']) cases.push([field, -1]);
    for (const field of ['amplitude', 'v1', 'points', 'modulationIndex', 'signalFrequency']) cases.push([field, 1]);
    for (const [field, value] of cases) {
      const input = fixture(kind);
      if (input.input.format !== 'spice-ts') throw new Error('native required');
      if (value === undefined) delete input.input.document.circuit.components[0]!.params[field];
      else input.input.document.circuit.components[0]!.params[field] = value;
      for (const method of ['validate', 'simulate'] as const) {
        const result = await engine[method](input, { requestId: 'invalid' });
        expect(result, `${field} ${String(value)} ${method}: ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code: expect.any(String), phase: 'validation' } });
      }
    }
    for (const limit of ['maxComponents', 'maxResultPoints', 'maxSerializedResultBytes'] as const) {
      const result = await engine.simulate({ ...fixture(kind), options: { limits: { [limit]: 2 } } }, { requestId: 'limit' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit } } });
    }
    const pending = engine.simulate(fixture(kind), { requestId: 'cancel-am' });
    expect(await engine.cancel('cancel-am')).toEqual({ requestId: 'cancel-am', status: 'cancelling' });
    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  } finally { await engine.close(); }
}, 30000);
