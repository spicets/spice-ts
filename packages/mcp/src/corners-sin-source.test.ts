import { expect, it } from 'vitest';
import { cornersProperties } from './corners.js';
import { executeTool } from './server.js';
import { runCorners } from './corners.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const sin = { waveform: 'sin', offset: 0, amplitude: 1, frequency: 1000, delay: 0.0001, damping: 0, phase: 30 };
const deck = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'sense'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'sense', { ...sin }),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
    ...(type === 'I' ? [component('V', 'VSense', 'sense', 'out', { dc: 0 }), component('C', 'C1', 'out', '0', { capacitance: 1e-9 })] : []),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }],
} } });
const measure = (signal: string, at: number) => ({ kind: 'at', signal, analysis: 0, at });
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(b));

it('exposes and applies native sinusoidal source overrides', async () => {
  expect(cornersProperties.corners.items.properties).toHaveProperty('sinSources');
  const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    { type: 'V', name: 'Drive', id: 'Drive', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { waveform: 'sin', offset: 0, amplitude: 1, frequency: 1000 } },
    { type: 'R', name: 'R1', id: 'R1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }] } } };
  const result = await executeTool('spice_corners', { request, measurement: { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.00025 }, corners: [{ name: 'sin', sinSources: { drive: { offset: 1, amplitude: 2, frequency: 1000 } } }] });
  expect(result.structuredContent).toMatchObject({ corners: [{ status: 'complete', value: expect.any(Number) }] });
  expect((result.structuredContent as { corners: { value: number }[] }).corners[0].value).toBeGreaterThan(2.99);
});

it.each(['V', 'I'])('matches explicit %s decks and preserves source fields and input', async type => {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: 'sin-corners', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const excitations = type === 'V' ? [{ offset: 1, amplitude: 2, frequency: 1000 }, { offset: 2, amplitude: 4, frequency: 2000 }] :
      [{ offset: 0.001, amplitude: 0.002, frequency: 1000 }, { offset: 0.002, amplitude: 0.004, frequency: 2000 }];
    const measurements = [0.00005, 0.00035].flatMap((at, i) => [
      { id: `v${i}`, measurement: measure('v(out)', at) },
      ...(type === 'I' ? [{ id: `i${i}`, measurement: measure('i(VSense)', at) }] : []),
    ]);
    const request = deck(type);
    const args = { request, measurements, corners: excitations.map((e, i) => ({ name: `c${i}`, sinSources: { dRiVe: e } })) };
    const before = JSON.stringify(args);
    const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
    const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
    expect(validate(args).valid).toBe(true);
    expect(validate({ ...args, corners: [{ name: 'bad', sinSources: { Drive: { offset: 1, amplitude: -1, frequency: 1 } } }] }).valid).toBe(false);
    const captures: SimulationRequestV1[] = [];
    const result = await runCorners(args, request as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      captures.push(changed);
      expect(JSON.stringify(args)).toBe(before);
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    const entries = result.corners as { status: string; measurements: { value: number }[] }[];
    for (const [i, excitation] of excitations.entries()) {
      expect(entries[i].status).toBe('complete');
      const explicit = deck(type);
      explicit.input.document.circuit.components[0].params = { ...sin, ...excitation };
      expect(captures[i]).toEqual(explicit);
      const direct = await client.callTool({ name: 'spice_measure', arguments: { request: explicit, measurements: measurements.map(m => m.measurement) } });
      const reference = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
      entries[i].measurements.forEach((m, j) => {
        close(m.value, reference[j].value);
        process.stdout.write(`sin ${type} corner=${i} measurement=${j} actual=${m.value} explicit=${reference[j].value} error=${Math.abs(m.value - reference[j].value)}\n`);
      });
      close(entries[i].measurements[0].value, (excitation.offset + excitation.amplitude * Math.sin(Math.PI / 6)) * (type === 'I' ? 1000 : 1));
      if (type === 'I') close(entries[i].measurements[0].value, entries[i].measurements[1].value * 1000);
      if (type === 'V') {
        const expected = excitation.offset + excitation.amplitude * Math.sin(2 * Math.PI * excitation.frequency * 0.00025 + Math.PI / 6);
        expect(Math.abs(entries[i].measurements[1].value - expected)).toBeLessThan(0.005);
      }
    }
    close(entries[1].measurements[0].value, 2 * entries[0].measurements[0].value);
    expect(Math.abs(entries[1].measurements[type === 'I' ? 2 : 1].value - 2 * entries[0].measurements[type === 'I' ? 2 : 1].value)).toBeGreaterThan(1);
    expect(JSON.stringify(args)).toBe(before);
  } finally { await client.close(); await server.close(); }
});

it('isolates invalid overrides and rejects ambiguous and non-native targets', async () => {
  const good = { offset: 0, amplitude: 1, frequency: 1000 };
  const bad: unknown[] = [{ missing: good }, { Drive: good, DRIVE: good }, { RLoad: good }, { 'bad name': good }, null, [],
    { Drive: null }, { Drive: {} }, { Drive: { ...good, extra: 1 } }, { Drive: { ...good, amplitude: -1 } },
    ...[0, -1].map(frequency => ({ Drive: { ...good, frequency } })),
    ...['offset', 'amplitude', 'frequency'].flatMap(key => [NaN, Infinity, -Infinity, '1'].map(value => ({ Drive: { ...good, [key]: value } })))];
  const args = { request: deck(), measurement: measure('v(out)', 0.0003), corners: [...bad.map((sinSources, i) => ({ name: `bad${i}`, sinSources })), { name: 'good', sinSources: { drive: good } }] };
  const result = await executeTool('spice_corners', args);
  const entries = (result.structuredContent as { corners: unknown[] }).corners;
  bad.forEach((_, i) => expect(entries[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
  expect(entries[bad.length]).toMatchObject({ status: 'complete' });
  const duplicate = deck(); duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', sin));
  const wrong = deck(); wrong.input.document.circuit.components[0].params = { waveform: 'pulse' };
  for (const request of [duplicate, wrong]) {
    const response = await executeTool('spice_corners', { request, measurement: args.measurement, corners: [{ name: 'bad', sinSources: { Drive: good } }] });
    expect(response).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] } });
  }
  for (const format of ['spice', 'circuit-json'] as const) {
    const request = format === 'spice' ? { apiVersion: '1', input: { format, source: '* test\n.end' } } : { apiVersion: '1', input: { format, circuit: [] } };
    const response = await runCorners({ measurement: args.measurement, corners: [{ name: 'bad', sinSources: {} }] }, request as SimulationRequestV1, format, async () => { throw new Error('unexpected execution'); }, () => {});
    expect(response.corners[0]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
  }
});
