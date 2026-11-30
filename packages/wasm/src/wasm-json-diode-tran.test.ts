import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as coreModule from '@spice-ts/core';
import { Circuit, simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateLinearOpWasmV1, validateLinearOpWasmV1 } from './numeric-wasm.js';

const component = (type: string, name: string, nets: string[], params: Record<string, string | number>, model?: string) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params, ...(model ? { model } : {}) });
const request: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'junction', type: 'D', params: { IS: 1e-14, N: 1, RS: 2 } }], subcircuits: [],
  circuit: { nets: ['in', 'a', 'out'], components: [
    component('V', 'V1', ['in', '0'], { waveform: 'sin', offset: 0, amplitude: 2, frequency: 1000 }),
    component('R', 'R1', ['in', 'a'], { resistance: 100 }), component('D', 'D1', ['a', 'out'], {}, 'junction'),
    component('R', 'R2', ['out', '0'], { resistance: 1000 }), component('C', 'C1', ['out', '0'], { capacitance: 1e-7 }),
  ] }, analyses: [{ type: 'tran', timestep: 1e-6, stopTime: 0.002 }],
} } };
const doc = (r: SimulationRequestV1) => { if (r.input.format !== 'spice-ts') throw new Error('native required'); return r.input.document; };
const rectifier = 'V1 in 0 SIN(0 2 1k)\nR1 in a 100\nD1 a out junction\nR2 out 0 1k\nC1 out 0 100n\n.model junction D(IS=1e-14 N=1 RS=2)\n.tran 1u 2m';
const clipper = 'V1 in 0 2\nR1 in out 1k\nD1 out 0 junction\n.model junction D(IS=1e-14 N=1 RS=2)\n.tran 1u 2m';
const fixture = (kind: string) => {
  const r = structuredClone(request);
  if (kind === 'clipper') {
    const d = doc(r); d.circuit.nets = ['in', 'out']; d.circuit.components = [
      component('V', 'V1', ['in', '0'], { dc: 2 }), component('R', 'R1', ['in', 'out'], { resistance: 1000 }),
      component('D', 'D1', ['out', '0'], {}, 'junction'),
    ];
  }
  return r;
};

it.each(['clipper', 'rectifier'])('compares all %s signals at matched times', async kind => {
  const input = fixture(kind);
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const native = await engine.simulate(input, { requestId: 'native' });
    const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: kind === 'clipper' ? clipper : rectifier } }, { requestId: 'text' });
    const core = await simulateProtocolV1(input);
    expect(native, JSON.stringify(native)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    expect(text, JSON.stringify(text)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
    if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
    const a = native.data.analyses[0], b = text.data.analyses[0], c = core.analyses[0];
    if (a?.type !== 'tran' || b?.type !== 'tran' || c?.type !== 'tran') throw new Error('Expected transient');
    expect(a.timeS.length).toBeGreaterThan(10); expect(a.timeS.at(-1)).toBe(0.002); expect(a.timeS).toEqual(b.timeS); expect(a.timeS).toEqual(c.timeS);
    const errors = { text: { max: 0, sum: 0 }, core: { max: 0, sum: 0 } }; let count = 0;
    for (const field of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(b[field]).sort());
      expect(Object.keys(a[field]).sort()).toEqual(Object.keys(c[field]).sort());
      for (const [name, values] of Object.entries(a[field])) {
        expect(values).toHaveLength(a.timeS.length);
        values.forEach((value, i) => {
          expect(Number.isFinite(value)).toBe(true);
          for (const [label, reference] of [['text', b], ['core', c]] as const) {
            const expected = reference[field][name]![i]!; const delta = Math.abs(value - expected);
            expect(Number.isFinite(expected)).toBe(true); expect(delta, `${label} ${field}.${name}[${i}]`).toBeLessThanOrEqual(1e-12);
            errors[label].max = Math.max(errors[label].max, delta); errors[label].sum += delta * delta;
          }
          count++;
        });
      }
    }
    console.log('diode parity', JSON.stringify({ kind, points: a.timeS.length, count, text: { max: errors.text.max, rms: Math.sqrt(errors.text.sum / count) }, core: { max: errors.core.max, rms: Math.sqrt(errors.core.sum / count) }, tolerance: 1e-12 }));
    if (kind === 'clipper') {
      for (let i = 0; i < a.timeS.length; i++) {
        const out = a.voltagesV.out![i]!;
        expect(out).toBeGreaterThan(0.4); expect(out).toBeLessThan(1);
        expect(Math.abs((2 - out) / 1000 + a.currentsA.V1![i]!)).toBeLessThan(1e-12);
      }
    } else {
      expect(Math.max(...a.voltagesV.out!)).toBeGreaterThan(0.5);
      for (let i = 0; i < a.timeS.length; i++) expect(Math.abs((a.voltagesV.in![i]! - a.voltagesV.a![i]!) / 100 + a.currentsA.V1![i]!)).toBeLessThan(1e-12);
    }
  } finally { await engine.close(); }
});

it('solves a renamed native diode transient like text WASM and native core', async () => {
  const input = fixture('clipper');
  Object.assign(doc(input).circuit.components[2]!, { name: 'clamp', id: 'clamp' });
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const native = await engine.simulate(input, { requestId: 'renamed-diode' });
    const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: clipper } }, { requestId: 'text-diode' });
    const core = await simulateProtocolV1(input);
    if (!native.ok || !text.ok || native.data.analyses[0]?.type !== 'tran' || text.data.analyses[0]?.type !== 'tran' || core.analyses[0]?.type !== 'tran') throw new Error('Expected transient results');
    const a = native.data.analyses[0], b = text.data.analyses[0], c = core.analyses[0];
    expect(a.voltagesV.out![0]).toBeCloseTo(c.voltagesV.out![0]!, 12);
    expect(a.timeS).toEqual(b.timeS);
    expect(a.timeS).toEqual(c.timeS);
    for (let i = 0; i < a.timeS.length; i++) {
      expect(a.voltagesV.out![i]).toBeCloseTo(b.voltagesV.out![i]!, 12);
      expect(a.voltagesV.out![i]).toBeCloseTo(c.voltagesV.out![i]!, 12);
    }
  } finally { await engine.close(); }
});

it('distinguishes diode orientation with an independent load check', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const input = fixture('clipper');
    doc(input).circuit.components[2]!.ports.reverse();
    const result = await engine.simulate(input, { requestId: 'reverse' });
    if (!result.ok || result.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify(result));
    const a = result.data.analyses[0];
    for (let i = 0; i < a.timeS.length; i++) {
      expect(a.voltagesV.out![i]!).toBeGreaterThan(1.99);
      expect(Math.abs((2 - a.voltagesV.out![i]!) / 1000 + a.currentsA.V1![i]!)).toBeLessThan(1e-12);
    }
  } finally { await engine.close(); }
});

it.each(['V', 'I'])('supports DC, pulse and sine %s sources with matched text results', async type => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm', maxPoints: 20000 });
  try {
    for (const waveform of ['dc', 'pulse', 'sin'] as const) {
      const input = fixture('clipper'); const d = doc(input);
      const magnitude = type === 'V' ? 2 : 0.002;
      const params: Record<string, string | number> = waveform === 'dc' ? { dc: magnitude } : waveform === 'pulse' ? { waveform, v1: 0, v2: magnitude, delay: 0, rise: 1e-6, fall: 1e-6, width: 0.0003, period: 0.0006 } : { waveform, offset: 0, amplitude: magnitude, frequency: 1000 };
      d.circuit.components[0] = component(type, `${type}1`, type === 'V' ? ['in', '0'] : ['0', 'in'], params);
      const source = `${type}1 ${type === 'V' ? 'in 0' : '0 in'} ${waveform === 'dc' ? magnitude : waveform === 'pulse' ? `PULSE(0 ${magnitude} 0 1u 1u 300u 600u)` : `SIN(0 ${magnitude} 1k)`}`;
      if (type === 'I') d.circuit.components.push(component('R', 'R3', ['in', '0'], { resistance: 1000 }));
      const text = clipper.replace('V1 in 0 2', `${source}${type === 'I' ? '\nR3 in 0 1k' : ''}`);
      const a = await engine.simulate(input, { requestId: 'native-source' });
      const b = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source: text } }, { requestId: 'text-source' });
      if (!a.ok || !b.ok || a.data.analyses[0]?.type !== 'tran' || b.data.analyses[0]?.type !== 'tran') throw new Error(JSON.stringify({ a, b }));
      const x = a.data.analyses[0], y = b.data.analyses[0];
      expect(x.timeS).toEqual(y.timeS);
      // Independent waveform oracle: the current-source case uses KCL at in.
      x.timeS.forEach((time, i) => {
        const phase = time % 0.0006;
        const pulse = phase < 1e-6 ? phase / 1e-6 : phase < 0.000301 ? 1 : phase < 0.000302 ? (0.000302 - phase) / 1e-6 : 0;
        const expected = magnitude * (waveform === 'dc' ? 1 : waveform === 'pulse' ? pulse : Math.sin(2 * Math.PI * 1000 * time));
        const observed = type === 'V' ? x.voltagesV.in![i]! : (2 * x.voltagesV.in![i]! - x.voltagesV.out![i]!) / 1000;
        expect(Math.abs(observed - expected), `${type} ${waveform} at ${time}`).toBeLessThan(1e-12);
      });
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [name, values] of Object.entries(x[field])) values.forEach((value, i) => {
        expect(Number.isFinite(value)).toBe(true);
        expect(Math.abs(value - y[field][name]![i]!)).toBeLessThanOrEqual(1e-12);
      });
    }
  } finally { await engine.close(); }
});

it('uses native compilation and real WASM without conversion or core solve', async () => {
  const compile = vi.spyOn(Circuit.prototype, 'compile');
  const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected conversion'); });
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected core solve'); });
  const protocol = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected protocol solve'); });
  try {
    expect(validateLinearOpWasmV1(request)).toMatchObject({ status: 'valid' });
    const bytes = readFileSync(new URL('../native/dense-solver.wasm', import.meta.url));
    expect((await simulateLinearOpWasmV1(request, bytes)).analyses[0]?.type).toBe('tran');
    expect(compile).toHaveBeenCalled(); expect(instantiate).toHaveBeenCalled();
    expect(conversion).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(protocol).not.toHaveBeenCalled();
  } finally { compile.mockRestore(); conversion.mockRestore(); instantiate.mockRestore(); fallback.mockRestore(); protocol.mockRestore(); }
});

it('rejects malformed diode circuits and resource overruns with structured errors', async () => {
  const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
  try {
    const edits: Array<(r: SimulationRequestV1) => void> = [
      r => { delete doc(r).circuit.components[2]!.model; },
      r => { doc(r).circuit.components[2]!.model = 'missing'; },
      r => { doc(r).models[0]!.type = 'NPN'; },
      r => { doc(r).circuit.components[2]!.ports.pop(); },
      r => { doc(r).models[0]!.params.IKF = 1; },
      r => { doc(r).circuit.components[2]!.params.AREA = 2; },
      r => { Object.assign(doc(r).analyses[0]!, { timestep: 0 }); },
      r => { Object.assign(doc(r).analyses[0]!, { stopTime: Infinity }); },
      r => { Object.assign(doc(r).analyses[0]!, { uic: true }); },
      r => { doc(r).circuit.components.push(component('L', 'L1', ['out', '0'], { inductance: 1 })); },
    ];
    for (const edit of edits) {
      const input = structuredClone(request); edit(input);
      const result = await engine.simulate(input, { requestId: 'negative' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { phase: 'validation' } });
    }
    for (const limit of ['maxComponents', 'maxResultPoints', 'maxSerializedResultBytes'] as const) {
      const result = await engine.simulate({ ...structuredClone(request), options: { limits: { [limit]: 2 } } }, { requestId: 'limit' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', details: { limit } } });
    }
  } finally { await engine.close(); }
});
