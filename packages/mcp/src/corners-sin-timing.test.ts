import { expect, it } from 'vitest';
import { executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const original = { waveform: 'sin', offset: 0, amplitude: 1, frequency: 1000, delay: 0.0001, damping: 20, phase: 30 };
const deck = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...original }),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }],
} } });
const measure = (at: number) => ({ kind: 'at', signal: 'v(out)', analysis: 0, at });

it('accepts a native SIN timing corner', async () => {
  const result = await executeTool('spice_corners', { request: deck(), measurement: measure(0.00035), corners: [
    { name: 'timed', sinSources: { drive: { offset: 1, amplitude: 2, frequency: 1000, delay: 0.0002, damping: 100, phase: 45 } } },
  ] });
  expect(result.structuredContent).toMatchObject({ corners: [{ status: 'complete', value: expect.any(Number) }] });
});

const close = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-10 * Math.abs(expected)));
};

it.each(['V', 'I'])('matches independent native %s requests through MCP', async type => {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: 'sin-timing', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const scale = type === 'V' ? 1 : 0.001;
    const base = { offset: scale, amplitude: 2 * scale, frequency: 1000 };
    const overrides = [
      { ...base, delay: 0.0002, damping: 100, phase: 45 },
      { ...base, delay: 0, damping: 0, phase: 0 },
      { ...base },
      { ...base, phase: -20 },
      { ...base, delay: 0 },
      { ...base, damping: 0 },
    ];
    const times = [0.00005, 0.00035];
    const measurements = times.map((at, i) => ({ id: `m${i}`, measurement: measure(at) }));
    const request = deck(type);
    const before = structuredClone(request);
    const args = { request, measurements, corners: overrides.map((value, i) => ({ name: `c${i}`, sinSources: { dRiVe: value } })) };
    const schema = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!.inputSchema;
    expect(new AjvJsonSchemaValidator().getValidator(schema)(args).valid).toBe(true);
    const response = await client.callTool({ name: 'spice_corners', arguments: args });
    const corners = (response.structuredContent as { corners: { status: string; measurements: { value: number }[] }[] }).corners;
    for (const [i, override] of overrides.entries()) {
      expect(corners[i].status).toBe('complete');
      const explicit = deck(type);
      explicit.input.document.circuit.components[0].params = { ...original, ...override };
      const direct = await client.callTool({ name: 'spice_measure', arguments: { request: explicit, measurements: measurements.map(m => m.measurement) } });
      const values = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
      for (const [j, value] of values.entries()) {
        close(corners[i].measurements[j].value, value.value);
        process.stdout.write(`SIN ${type} case=${i} t=${times[j]} actual=${corners[i].measurements[j].value} expected=${value.value}\n`);
      }
    }
    const timed = { ...base, delay: 0.0002, damping: 100, phase: 45 };
    const expected = timed.offset + timed.amplitude * Math.exp(-timed.damping * (times[1] - timed.delay)) * Math.sin(2 * Math.PI * timed.frequency * (times[1] - timed.delay) + timed.phase * Math.PI / 180);
    close(corners[0].measurements[0].value, (base.offset + base.amplitude * Math.sin(timed.phase * Math.PI / 180)) * (type === 'I' ? 1000 : 1));
    const interpolationBound = timed.amplitude * (2 * Math.PI * timed.frequency + timed.damping) * 0.00001 * (type === 'I' ? 1000 : 1);
    expect(Math.abs(corners[0].measurements[1].value - expected * (type === 'I' ? 1000 : 1))).toBeLessThan(interpolationBound);
    process.stdout.write(`SIN ${type} formula expected=${expected * (type === 'I' ? 1000 : 1)} actual=${corners[0].measurements[1].value}\n`);
    expect(request).toEqual(before);
  } finally { await client.close(); await server.close(); }
});

it('agrees on invalid timing fields and isolates target failures', async () => {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: 'sin-invalid', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const good = { offset: 1, amplitude: 2, frequency: 1000, delay: 0.0002, damping: 100, phase: 45 };
    const invalid = [
      ...['delay', 'damping'].map(k => ({ ...good, [k]: -1 })),
      ...['delay', 'damping', 'phase'].flatMap(k => [NaN, Infinity, -Infinity, '1'].map(v => ({ ...good, [k]: v }))),
      { ...good, unexpected: 1 },
    ];
    const request = deck();
    const schema = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!.inputSchema;
    const validate = new AjvJsonSchemaValidator().getValidator(schema);
    const base = { request, measurement: measure(0.00035) };
    for (const value of invalid) {
      const args = { ...base, corners: [{ name: 'bad', sinSources: { drive: value } }] };
      expect(validate(JSON.parse(JSON.stringify(args))).valid, JSON.stringify(value)).toBe(false);
      const result = await executeTool('spice_corners', args);
      expect(result.structuredContent).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
    const corners = [
      { name: 'unknown', sinSources: { missing: good } },
      { name: 'aliases', sinSources: { Drive: good, drive: good } },
      { name: 'wrong', sinSources: { RLoad: good } },
      { name: 'good', sinSources: { drive: good } },
    ];
    expect(validate({ ...base, corners }).valid).toBe(true);
    const result = await executeTool('spice_corners', { ...base, corners });
    expect(result.structuredContent).toMatchObject({ corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'failed', error: { code: 'INVALID_REQUEST' } },
      { status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'complete' },
    ] });
    const wrong = deck(); wrong.input.document.circuit.components[0].params = { waveform: 'pulse' };
    const wrongResult = await executeTool('spice_corners', { ...base, request: wrong, corners: [corners[3]] });
    expect(wrongResult.structuredContent).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
  } finally { await client.close(); await server.close(); }
});
