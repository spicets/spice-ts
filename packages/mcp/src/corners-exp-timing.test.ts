import { expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './index.js';
import { executeTool } from './server.js';
import { runCorners } from './corners.js';
import { measureResult } from './measure.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'exp', v1: 0, v2: 1, td1: 0.0002, tau1: 0.0005, td2: 0.002, tau2: 0.0005, dc: 0.1 };
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'V' ? 'drive' : '0', type === 'V' ? '0' : 'out', { ...waveform }),
    ...(type === 'V' ? [component('R', 'RSeries', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
    component('C', 'CLoad', 'out', '0', { capacitance: 1e-6 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.005 }],
} } });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.003 };
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

it.each(['V', 'I'])('replays each %s EXP timing corner using native simulation and the measurement reducer', async type => {
  const scale = type === 'V' ? 1 : 0.001;
  const base = { v1: 0, v2: scale };
  const overrides = [base, { ...base, td1: 0.0008 }, { ...base, tau1: 0.001 }, { ...base, td2: 0.0035 },
    { ...base, tau2: 0.0015 }, { ...base, td1: 0, tau1: 0, td2: 0, tau2: 0 },
    { ...base, td1: 0.0004, tau1: 0.0008, td2: 0.0025, tau2: 0.001 }];
  const args = { request: request(type), measurement, corners: overrides.map((value, i) => ({ name: `c${i}`, expSources: { dRiVe: value } })) };
  const before = structuredClone(args); freeze(args);
  const result = await executeTool('spice_corners', args);
  const corners = (result.structuredContent as { corners: { status: string; value: number }[] }).corners;
  const values: number[] = [];
  for (const [i, override] of overrides.entries()) {
    expect(corners[i].status, JSON.stringify(corners[i])).toBe('complete');
    const explicit = request(type);
    Object.assign(explicit.input.document.circuit.components[0].params, override);
    const direct = await simulateProtocolV1(explicit as SimulationRequestV1);
    const reduced = measureResult(direct, [measurement]).measurements[0];
    if ('error' in reduced) throw new Error(reduced.error.message);
    const expected = reduced.value;
    const actual = corners[i].value;
    const error = Math.abs(actual - expected);
    expect(error).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(expected));
    values.push(actual);
    process.stdout.write(`EXP_TIMING ${type} c${i} actual=${actual} expected=${expected} error=${error}\n`);
  }
  expect(new Set(values).size).toBeGreaterThan(2);
  expect(args).toEqual(before);
  expect((await executeTool('spice_corners', args)).structuredContent).toEqual(result.structuredContent);
  const observed: SimulationRequestV1[] = [];
  await runCorners(args, args.request as SimulationRequestV1, 'spice-ts', async (changed, list) => {
    observed.push(changed);
    return executeTool('spice_measure', { request: changed, measurements: list });
  }, () => {});
  expect(observed).toHaveLength(overrides.length);
  for (const [i, override] of overrides.entries()) {
    const expected = structuredClone(before.request);
    Object.assign(expected.input.document.circuit.components[0].params, override);
    expect(observed[i]).toEqual(expected);
  }
}, 60000);

it('validates timing consistently and isolates invalid targets', async () => {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(); const client = new Client({ name: 'exp-timing', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const validate = new AjvJsonSchemaValidator().getValidator((await client.listTools()).tools.find(t => t.name === 'spice_corners')!.inputSchema);
    const base = { v1: 0, v2: 1 };
    const invalid = [...['td1', 'tau1', 'td2', 'tau2'].flatMap(key => [-1, NaN, Infinity, -Infinity, '1'].map(value => ({ ...base, [key]: value }))),
      { ...base, extra: 1 }, { v1: 0 }, { v2: 1 }];
    const args = { request: request(), measurement };
    for (const key of ['td1', 'tau1', 'td2', 'tau2']) {
      expect(validate({ ...args, corners: [{ name: 'valid', expSources: { drive: { ...base, [key]: 0.001 } } }] }).valid).toBe(true);
    }
    for (const value of invalid) {
      const test = { ...args, corners: [{ name: 'bad', expSources: { Drive: value } }] };
      expect(validate(JSON.parse(JSON.stringify(test))).valid).toBe(false);
      expect((await executeTool('spice_corners', test)).structuredContent).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
    const corners = [{ name: 'unknown', expSources: { missing: base } }, { name: 'aliases', expSources: { Drive: base, drive: base } },
      { name: 'wrong', expSources: { RLoad: base } }, { name: 'good', expSources: { drive: { ...base, td1: 0 } } }];
    expect(validate({ ...args, corners }).valid).toBe(true);
    expect((await executeTool('spice_corners', { ...args, corners })).structuredContent).toMatchObject({ corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'failed', error: { code: 'INVALID_REQUEST' } },
      { status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'complete' },
    ] });
    const duplicate = request(); duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', waveform));
    const wrong = request(); wrong.input.document.circuit.components[0].params.waveform = 'pulse';
    for (const req of [duplicate, wrong]) {
      expect((await executeTool('spice_corners', { ...args, request: req, corners: [corners[3]] })).structuredContent).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
    for (const format of ['spice', 'circuit-json'] as const) {
      const result = await runCorners({ measurement, corners: [corners[3]] }, request() as SimulationRequestV1, format, async () => { throw new Error('unexpected'); }, () => {});
      expect(result).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
  } finally { await client.close(); await server.close(); }
});

it('preserves omitted native timing defaults', async () => {
  const req = request();
  const params = req.input.document.circuit.components[0].params;
  for (const key of ['td1', 'tau1', 'td2', 'tau2']) delete params[key];
  const override = { v1: 0, v2: 1, td1: 0 };
  const result = await executeTool('spice_corners', { request: req, measurement, corners: [{ name: 'defaulted', expSources: { drive: override } }] });
  const explicit = structuredClone(req);
  Object.assign(explicit.input.document.circuit.components[0].params, override);
  const reduced = measureResult(await simulateProtocolV1(explicit as SimulationRequestV1), [measurement]).measurements[0];
  if ('error' in reduced) throw new Error(reduced.error.message);
  expect(result.structuredContent).toMatchObject({ corners: [{ status: 'complete', value: reduced.value }] });
});
