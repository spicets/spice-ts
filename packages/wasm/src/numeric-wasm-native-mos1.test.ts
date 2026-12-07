import { afterAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as coreModule from '@spice-ts/core';
import { Circuit } from '@spice-ts/core';
import { simulateLinearOpWasmV1 } from './numeric-wasm.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from '@spice-ts/core/protocol';
import { createSpiceEngine } from './index.js';
import { simulateProtocolV1 } from '@spice-ts/core';

function document(): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'NM', type: 'NMOS', params: { LEVEL: 1, VTO: 1, KP: 0.001 } }], subcircuits: [],
    circuit: { nets: ['drain', 'gate'], components: [
      { type: 'V', id: 'VD', name: 'VD', ports: [{ name: 'p', net: 'drain' }, { name: 'n', net: '0' }], params: { dc: 2 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { dc: 2 } },
      { type: 'M', id: 'M1', name: 'M1', ports: [{ name: 'drain', net: 'drain' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }, { name: 'bulk', net: '0' }], model: 'NM', params: { W: 1e-5, L: 1e-6 } },
    ] }, analyses: [{ type: 'op' }],
  };
}
const request = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
const errors = { voltagesV: { count: 0, max: 0, sumSquares: 0 }, currentsA: { count: 0, max: 0, sumSquares: 0 } };
function compare(field: 'voltagesV' | 'currentsA', actual: number, expected: number, label: string) {
  const error = Math.abs(actual - expected);
  errors[field].count++;
  errors[field].max = Math.max(errors[field].max, error);
  errors[field].sumSquares += error * error;
  expect(Number.isFinite(actual), label).toBe(true);
  expect(error, label).toBeLessThanOrEqual((field === 'voltagesV' ? 1e-8 : 1e-10) + 1e-6 * Math.abs(expected));
}
const oracleLosses: string[] = [];
const oracleErrors: Record<string, { count: number; max: number; sumSquares: number; worst: string }> = {};
function oracleCompare(field: 'voltagesV' | 'currentsA', actual: number, expected: number, scale: number, label: string, fraction = 1e-6) {
  const error = Math.abs(actual - expected);
  const stats = oracleErrors[field] ??= { count: 0, max: 0, sumSquares: 0, worst: '' };
  stats.count++; stats.sumSquares += error * error;
  if (error > stats.max) { stats.max = error; stats.worst = `${label}: expected ${expected}, actual ${actual}`; }
  if (error > (field === 'voltagesV' ? 1e-8 : 1e-10)) oracleLosses.push(`${label}: expected ${expected}, actual ${actual}, absolute error ${error}`);
  expect(Number.isFinite(actual), label).toBe(true);
  // Existing OP corpus absolute floor and the existing 1%-of-peak DC corpus policy.
  expect(error, label).toBeLessThanOrEqual(fraction === 0.01 ? Math.max(1e-9, fraction * scale) : 1e-9 + fraction * scale);
}
afterAll(() => {
  process.stderr.write(`native MOS parity absolute errors ${JSON.stringify(Object.fromEntries(Object.entries(errors).map(([field, s]) => [field, { ...s, rms: Math.sqrt(s.sumSquares / s.count) }]))) }\n`);
  process.stderr.write(`ngspice differences above 1e-8 V / 1e-10 A: ${JSON.stringify(oracleLosses)}\n`);
  process.stderr.write(`ngspice-47 absolute errors ${JSON.stringify(Object.fromEntries(Object.entries(oracleErrors).map(([field, s]) => [field, { ...s, rms: Math.sqrt(s.sumSquares / s.count) }]))) }\n`);
});

describe('native MOS1 WASM', () => {
  it('simulates a native NMOS operating point', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(request(document()), { requestId: 'native-mos1' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true, metadata: { backend: 'spice-ts-wasm' } });
      if (!result.ok || result.data.analyses[0]?.type !== 'op') throw new Error('expected OP');
      // ngspice-47, authored titleless deck from the saturation case below; .op print v(drain) v(gate) i(VD) i(VG).
      const op = result.data.analyses[0];
      for (const [actual, reference] of [[op.voltagesV.drain!, 2], [op.voltagesV.gate!, 2], [op.currentsA.VD!, -0.005], [op.currentsA.VG!, 0]]) {
        expect(Math.abs(actual! - reference!)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(reference!));
      }
    } finally { await engine.close(); }
  });

  it.each(['NMOS', 'PMOS'] as const)('matches text and core for %s with body bias', async polarity => {
    const doc = document();
    const sign = polarity === 'NMOS' ? 1 : -1;
    doc.models[0]!.type = polarity;
    doc.models[0]!.params = { LEVEL: 1, VTO: sign, KP: 0.001, GAMMA: 0.4, PHI: 0.6 };
    doc.circuit.components[0]!.params.dc = sign * 2;
    doc.circuit.components[1]!.params.dc = sign * 2;
    doc.circuit.nets.push('bulk');
    doc.circuit.components.push({ type: 'V', id: 'VB', name: 'VB', ports: [{ name: 'p', net: 'bulk' }, { name: 'n', net: '0' }], params: { dc: -sign * 0.5 } });
    doc.circuit.components[2]!.ports[3]!.net = 'bulk';
    const source = `VD drain 0 ${sign * 2}\nVG gate 0 ${sign * 2}\nVB bulk 0 ${-sign * 0.5}\nM1 drain gate 0 bulk NM W=1e-5 L=1e-6\n.model NM ${polarity}(LEVEL=1 VTO=${sign} KP=0.001 GAMMA=0.4 PHI=0.6)\n.op`;
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const input = request(doc);
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
      // ngspice-47, identical authored source above. Voltages and all source currents.
      const expected = { voltagesV: { drain: sign * 2, gate: sign * 2, bulk: -sign * 0.5 }, currentsA: { VD: -sign * 0.003963305142053575, VG: 0, VB: sign * 3.02e-12 } };
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [key, value] of Object.entries(expected[field])) oracleCompare(field, a[field][key]!, value, Math.abs(value), `${polarity} body ${key}`);
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, value] of Object.entries(reference[field])) {
          compare(field, a[field][key]!, value, `${field}.${key}`);
        }
      }
    } finally { await engine.close(); }
  });

  it.each([['NMOS', 0, 2], ['NMOS', 2, 0.2], ['NMOS', 2, 2], ['PMOS', 0, -2], ['PMOS', -2, -0.2], ['PMOS', -2, -2]] as const)('compares %s gate %s drain %s against text and core', async (polarity, gate, drain) => {
    const doc = document();
    doc.models[0]!.type = polarity;
    doc.models[0]!.params.VTO = polarity === 'NMOS' ? 1 : -1;
    doc.circuit.components[0]!.params.dc = drain;
    doc.circuit.components[1]!.params.dc = gate;
    const source = `VD drain 0 ${drain}\nVG gate 0 ${gate}\nM1 drain gate 0 0 NM W=1e-5 L=1e-6\n.model NM ${polarity}(LEVEL=1 VTO=${doc.models[0]!.params.VTO} KP=0.001)\n.op`;
    const sign = polarity === 'NMOS' ? 1 : -1;
    const current = gate === 0 ? -sign * 2.01e-12 : Math.abs(drain) < 1 ? -sign * 0.0018000000002100002 : -sign * 0.005000000002010002;
    const input = request(doc);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
      const expected = { voltagesV: { drain, gate }, currentsA: { VD: current, VG: 0 } };
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [key, value] of Object.entries(expected[field])) oracleCompare(field, a[field][key]!, value, Math.abs(value), `${polarity} ${gate} ${drain} ${key}`);
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, value] of Object.entries(reference[field])) compare(field, a[field][key]!, value, `${field}.${key}`);
      }
    } finally { await engine.close(); }
  });

  it.each([{ RD: 10, RS: 20 }, { RSH: 10 }] as const)('matches series resistance model %j', async series => {
    const doc = document();
    Object.assign(doc.models[0]!.params, series);
    const source = `VD drain 0 2\nVG gate 0 2\nM1 drain gate 0 0 NM W=1e-5 L=1e-6\n.model NM NMOS(LEVEL=1 VTO=1 KP=0.001 ${Object.entries(series).map(([k, v]) => `${k}=${v}`).join(' ')})\n.op`;
    const input = request(doc);
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
      const expected = { voltagesV: { drain: 2, gate: 2 }, currentsA: { VD: 'RD' in series ? -0.004196010847001786 : -0.0045548849916369205, VG: 0 } };
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [key, value] of Object.entries(expected[field])) oracleCompare(field, a[field][key]!, value, Math.abs(value), `series ${key}`);
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, value] of Object.entries(reference[field])) compare(field, a[field][key]!, value, `${field}.${key}`);
      }
    } finally { await engine.close(); }
  });

  it('matches a complementary inverter DC transfer sweep', async () => {
    const doc = document();
    doc.models = [{ name: 'NM', type: 'NMOS', params: { LEVEL: 1, VTO: 1, KP: 0.001 } }, { name: 'PM', type: 'PMOS', params: { LEVEL: 1, VTO: -1, KP: 0.001 } }];
    doc.circuit.nets = ['vdd', 'out', 'gate'];
    doc.circuit.components = [
      { type: 'V', id: 'VD', name: 'VD', ports: [{ name: 'p', net: 'vdd' }, { name: 'n', net: '0' }], params: { dc: 5 } },
      { type: 'V', id: 'VG', name: 'VG', ports: [{ name: 'p', net: 'gate' }, { name: 'n', net: '0' }], params: { dc: 0 } },
      { type: 'M', id: 'MN', name: 'MN', ports: [{ name: 'drain', net: 'out' }, { name: 'gate', net: 'gate' }, { name: 'source', net: '0' }, { name: 'bulk', net: '0' }], model: 'NM', params: { W: 1e-5, L: 1e-6 } },
      { type: 'M', id: 'MP', name: 'MP', ports: [{ name: 'drain', net: 'out' }, { name: 'gate', net: 'gate' }, { name: 'source', net: 'vdd' }, { name: 'bulk', net: 'vdd' }], model: 'PM', params: { W: 1e-5, L: 1e-6 } },
    ];
    doc.analyses = [{ type: 'dc', source: 'VG', start: 0, stop: 5, step: 0.5 }];
    const source = 'VD vdd 0 5\nVG gate 0 0\nMN out gate 0 0 NM W=1e-5 L=1e-6\nMP out gate vdd vdd PM W=1e-5 L=1e-6\n.model NM NMOS(LEVEL=1 VTO=1 KP=0.001)\n.model PM PMOS(LEVEL=1 VTO=-1 KP=0.001)\n.dc VG 0 5 0.5';
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const input = request(doc);
      const native = await engine.simulate(input, { requestId: 'native' });
      const text = await engine.simulate({ apiVersion: '1', input: { format: 'spice', source } }, { requestId: 'text' });
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      const a = native.data.analyses[0], b = text.data.analyses[0], c = (await simulateProtocolV1(input)).analyses[0];
      if (a?.type !== 'dc' || b?.type !== 'dc' || c?.type !== 'dc') throw new Error('expected DC');
      expect(a.axis.values).toHaveLength(11);
      // ngspice-47, identical inverter source above, .control dc VG 0 5 0.5; wrdata.
      const oracle = {
        voltagesV: { vdd: Array(11).fill(5) as number[], gate: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5], out: [4.99999999987475, 4.999999999859094, 4.999999999833001, 4.949489795718311, 4.73206628114557, 3.5039634144675507, 0.267944256174388, 0.05051020428168981, 1.6527117877821156e-10, 1.431428085661779e-10, 1.252499999944856e-10] },
        currentsA: { VD: [-5.009959669361056e-12, -5.009954395803787e-12, -5.009976183881855e-12, -0.0012500000049594652, -0.005000000004742069, -0.011250000003513958, -0.0050000000047420575, -0.0012500000049594881, -5.009999999834732e-12, -5.0099999998568605e-12, -5.009999999874753e-12], VG: Array(11).fill(0) as number[] },
      };
      for (const field of ['voltagesV', 'currentsA'] as const) for (const [key, values] of Object.entries(oracle[field])) {
        const peak = Math.max(...values.map(Math.abs));
        values.forEach((value, i) => oracleCompare(field, a[field][key]![i]!, value, peak, `DC ${key}[${i}]`, 0.01));
      }
      for (const reference of [b, c]) expect(a.axis.values).toEqual(reference.axis.values);
      for (const reference of [b, c]) for (const field of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(a[field]).sort()).toEqual(Object.keys(reference[field]).sort());
        for (const [key, values] of Object.entries(reference[field])) {
          expect(a[field][key]).toHaveLength(values.length);
          values.forEach((value, i) => compare(field, a[field][key]![i]!, value, `${field}.${key}[${i}]`));
        }
      }
    } finally { await engine.close(); }
  });

  it('uses the native compiler and WASM without text or JS solve fallback', async () => {
    const compile = vi.spyOn(Circuit.prototype, 'compile');
    const conversion = vi.spyOn(Circuit.prototype, 'toNetlist').mockImplementation(() => { throw new Error('unexpected serialization'); });
    const parse = vi.spyOn(coreModule, 'parseTitleless').mockImplementation(() => { throw new Error('unexpected parser'); });
    const fallback = vi.spyOn(coreModule, 'simulate').mockImplementation(() => { throw new Error('unexpected JS solve'); });
    const protocol = vi.spyOn(coreModule, 'simulateProtocolV1').mockImplementation(() => { throw new Error('unexpected JS protocol solve'); });
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    try {
      const doc = document(); doc.circuit.components[2]!.params.M = 1;
      const result = await simulateLinearOpWasmV1(request(doc), readFileSync(new URL('../native/dense-solver.wasm', import.meta.url)));
      expect(result.analyses[0]).toMatchObject({ type: 'op' });
      expect(compile).toHaveBeenCalled(); expect(instantiate).toHaveBeenCalled();
      expect(conversion).not.toHaveBeenCalled(); expect(parse).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); expect(protocol).not.toHaveBeenCalled();
    } finally { compile.mockRestore(); conversion.mockRestore(); parse.mockRestore(); fallback.mockRestore(); protocol.mockRestore(); instantiate.mockRestore(); }
  });

  it.each([2, 0, -1])('rejects nonunit multiplicity %s rather than silently accepting it', async multiplicity => {
    const doc = document();
    doc.circuit.components[2]!.params.M = multiplicity;
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(request(doc), { requestId: 'nonunit' });
      expect(result).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE' } });
    } finally { await engine.close(); }
  });

  it('resolves model names and model parameter names case-insensitively', async () => {
    const doc = document();
    doc.circuit.components[2]!.model = 'nm';
    doc.models[0]!.params = { level: 1, vto: 1, kp: 0.001 };
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const result = await engine.simulate(request(doc), { requestId: 'case' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      if (!result.ok || result.data.analyses[0]?.type !== 'op') throw new Error('expected OP');
      oracleCompare('currentsA', result.data.analyses[0].currentsA.VD!, -0.005000000002010002, 0.005, 'case VD');
    } finally { await engine.close(); }
  });

  it.each(['op', 'dc'] as const)('rejects unsupported native MOS options for %s', async analysis => {
    const doc = document();
    if (analysis === 'dc') doc.analyses = [{ type: 'dc', source: 'VG', start: 0, stop: 2, step: 1 }];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const options of [{ temperature: 150 }, { nominalTemperature: 150 }, { integrationMethod: 'euler' as const }]) {
        for (const method of ['validate', 'simulate'] as const) {
          const result = await engine[method]({ ...request(doc), options }, { requestId: 'mos-options' });
          expect(result, `${analysis} ${method} ${JSON.stringify(options)} ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_FEATURE', phase: 'validation' } });
        }
      }
    } finally { await engine.close(); }
  });

  it('rejects invalid requests with structured validation errors', async () => {
    const cases: [string, (doc: SpiceTsCircuitDocumentV1) => void][] = [
      ['unknown model', d => { d.circuit.components[2]!.model = 'missing'; }],
      ['level', d => { d.models[0]!.params.LEVEL = 2; }],
      ['unknown parameter', d => { d.models[0]!.params.NOPE = 2; }],
      ['duplicate parameter', d => { d.models[0]!.params.kp = 2; }],
      ['nonfinite model', d => { d.models[0]!.params.KP = Infinity; }],
      ['nonfinite instance', d => { d.circuit.components[2]!.params.W = NaN; }],
      ['zero width', d => { d.circuit.components[2]!.params.W = 0; }],
      ['negative length', d => { d.circuit.components[2]!.params.L = -1; }],
      ['unknown instance parameter', d => { d.circuit.components[2]!.params.BAD = 1; }],
      ['invalid port name', d => { d.circuit.components[2]!.ports[0]!.name = 'bad'; }],
      ['unknown port net', d => { d.circuit.components[2]!.ports[0]!.net = 'missing'; }],
      ['missing port', d => { d.circuit.components[2]!.ports.pop(); }],
      ['duplicate port', d => { d.circuit.components[2]!.ports[1]!.name = 'drain'; }],
      ['AC', d => { d.analyses = [{ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 2 }]; }],
    ];
    const engine = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      for (const [label, mutate] of cases) {
        const doc = document(); mutate(doc);
        for (const method of ['validate', 'simulate'] as const) {
          const result = await engine[method](request(doc), { requestId: label });
          expect(result, `${label} ${JSON.stringify(result)}`).toMatchObject({ ok: false, error: { phase: 'validation' } });
        }
      }
      expect(await engine.simulate({ ...request(document()), options: { limits: { maxComponents: 1 } } }, { requestId: 'limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
      const sweep = document(); sweep.analyses = [{ type: 'dc', source: 'VG', start: 0, stop: 2, step: 0.1 }];
      expect(await engine.simulate({ ...request(sweep), options: { limits: { maxResultPoints: 2 } } }, { requestId: 'sweep-limit' })).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT' } });
    } finally { await engine.close(); }
  }, 30000);
});
