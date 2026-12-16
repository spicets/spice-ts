import { expect, it } from 'vitest';
import { executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
  { type: 'I', id: 'I1', name: 'I1', ports: [{ name: 'p', net: '0' }, { name: 'n', net: 'out' }], params: { waveform: 'dc', dc: 0.001 } },
  { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
] }, analyses: [{ type: 'op' }] } } };
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0 };

it('public corners applies a numeric native path', async () => {
  const result = await executeTool('spice_corners', { request, measurement, corners: [{ name: 'high', paths: { 'i1/params/dc': 0.002 } }] });
  expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'complete', value: expect.closeTo(2, 6) }] } });
});

it.each(['phase', 'bogus'])('rejects ignored DC source parameter %s in corners', async field => {
  const input = structuredClone(request);
  Object.assign(input.input.document.circuit.components[0].params, { phase: 20, bogus: 1 });
  const result = await executeTool('spice_corners', { request: input, measurement, corners: [{ name: 'bad', paths: { [`i1/params/${field}`]: 2 } }] });
  expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST', phase: 'validation' } }] } });
});

it.each(['spice_monte_carlo', 'spice_optimize'] as const)('rejects ignored native source fields in %s before execution', async name => {
  const input = structuredClone(request);
  Object.assign(input.input.document.circuit.components[0].params, { phase: 20 });
  const path = 'i1/params/phase';
  const args = name === 'spice_monte_carlo'
    ? { request: input, runs: 2, seed: 1, tolerances: [{ element: path, quantity: 'path', sigma: 0.1, distribution: 'uniform' }], measurements: [measurement] }
    : { request: input, parameters: [{ kind: 'path', name: path, min: 1, max: 2 }], objective: measurement, target: 1 };
  const result = await executeTool(name, args);
  expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
});

it('public Monte Carlo applies a numeric native path', async () => {
  const result = await executeTool('spice_monte_carlo', { request, runs: 2, seed: 1, tolerances: [{ element: 'i1/params/dc', quantity: 'path', sigma: 0.1, distribution: 'uniform' }], measurements: [measurement] });
  expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  expect(result).toMatchObject({ structuredContent: { statistics: [{ count: 2 }] } });
});

it('advertises and roundtrips paths over MCP for all three tools', async () => {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: 'numeric-path-test', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const tools = (await client.listTools()).tools;
    const cases = [
      { name: 'spice_corners', args: { request, measurement, corners: [{ name: 'high', paths: { 'i1/params/dc': 0.002 } }] } },
      { name: 'spice_monte_carlo', args: { request, runs: 2, seed: 1, tolerances: [{ element: 'i1/params/dc', quantity: 'path', sigma: 0.1, distribution: 'uniform' }], measurements: [measurement] } },
      { name: 'spice_optimize', args: { request, parameters: [{ kind: 'path', name: 'i1/params/dc', min: 0.001, max: 0.003 }], objective: measurement, target: 2, tolerance: 0.001 } },
    ];
    for (const { name, args } of cases) {
      const schema = tools.find(t => t.name === name)!.inputSchema;
      expect(new AjvJsonSchemaValidator().getValidator(schema)(args).valid, name).toBe(true);
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, `${name}: ${JSON.stringify(result.structuredContent)}`).not.toBe(true);
    }
  } finally { await client.close(); await server.close(); }
}, 120000);
