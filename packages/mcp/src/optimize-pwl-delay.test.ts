import { expect, it } from 'vitest';
import { optimizeProperties, runOptimize, type Evaluation } from './optimize.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './index.js';
import { executeTool } from './server.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const deck = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { waveform: 'pwl', points: [{ time: 0, value: 0 }, { time: 0.001, value: type === 'V' ? 1 : 0.001 }, { time: 0.002, value: 0 }], repeat: 0.001, dc: 0 }),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.004 }],
} } });
const options = (type = 'V') => ({ request: deck(type), parameters: [{ kind: 'pwl-delay', name: 'dRiVe', min: 0, max: 0.0006 }], objective: { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.0008 }, target: 0.6, tolerance: 1e-3, maxEvaluations: 40 });

it('advertises PWL delay optimization', () => {
  expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('pwl-delay');
});

it('advertises and executes through MCP', async () => {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(); const client = new Client({ name: 'pwl-delay-test', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const tool = (await client.listTools()).tools.find(t => t.name === 'spice_optimize')!;
    const args = options(); args.parameters[0].max = 0; args.target = 0.8;
    expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid).toBe(true);
    const response = await client.callTool({ name: 'spice_optimize', arguments: args });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ bestParams: { dRiVe: 0 }, evaluations: 1 });
  } finally { await client.close(); await server.close(); }
});
it('optimizes a native PWL voltage source', async () => {
  const response = await executeTool('spice_optimize', options());
  expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  expect(response.structuredContent).toMatchObject({ converged: true });
});

type Result = { bestParams: Record<string, number>; achievedValue: number; evaluations: number; converged: boolean; history: Evaluation[] };

it.each(['V', 'I'])('optimizes %s ramp and replays the best request in core', async type => {
  const args = options(type); const before = structuredClone(args);
  const captured: SimulationRequestV1[] = [];
  const run = () => runOptimize(args, args.request as SimulationRequestV1, async (changed, measurements) => {
    captured.push(structuredClone(changed));
    return executeTool('spice_measure', { request: changed, measurements });
  }, () => {}) as Promise<Result>;
  const result = await run(); const repeated = await run();
  expect(result).toEqual(repeated);
  expect(args).toEqual(before);
  expect(result.converged).toBe(true);
  expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(1e-3);
  expect(Math.abs(result.bestParams.dRiVe - 0.0002)).toBeLessThanOrEqual(1e-6);
  expect(result.evaluations).toBeLessThanOrEqual(40);
  expect(result.history).toHaveLength(result.evaluations);
  for (const entry of result.history) {
    expect(Number.isFinite(entry.value) && Number.isFinite(entry.error)).toBe(true);
    expect(entry.error).toBe(Math.abs(entry.value - args.target));
    expect(entry.params.dRiVe).toBeGreaterThanOrEqual(0);
    expect(entry.params.dRiVe).toBeLessThanOrEqual(0.0006);
  }
  const best = result.history.findIndex(entry => entry.params.dRiVe === result.bestParams.dRiVe);
  expect(result.achievedValue).toBe(result.history[best].value);
  const expected = deck(type); expected.input.document.circuit.components[0].params.delay = result.bestParams.dRiVe;
  expect(captured[best]).toEqual(expected);
  const [actual, reference] = await Promise.all([simulateProtocolV1(captured[best]), simulateProtocolV1(expected as SimulationRequestV1)]);
  const a = actual.analyses[0], b = reference.analyses[0];
  if (a.type !== 'tran' || b.type !== 'tran') throw new Error('Expected transient');
  expect(a.timeS).toEqual(b.timeS);
  expect(a.timeS.length).toBeGreaterThanOrEqual(12);
  let maxError = 0;
  a.voltagesV.out.forEach((value, i) => {
    const error = Math.abs(value - b.voltagesV.out[i]); maxError = Math.max(maxError, error);
    expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(b.voltagesV.out[i]));
  });
  process.stdout.write(`PWL_OPT ${type} objectiveError=${Math.abs(result.achievedValue - args.target)} delay=${result.bestParams.dRiVe} evaluations=${result.evaluations} samples=${a.timeS.length} maxError=${maxError}\n`);
}, 30000);

it('accepts public schema and fixed zero delay without mutating input', async () => {
  const args = options(); args.parameters[0].max = 0; args.target = 0.8;
  const before = structuredClone(args);
  const schema = { type: 'object', properties: { parameters: optimizeProperties.parameters }, required: ['parameters'] };
  expect(new AjvJsonSchemaValidator().getValidator(schema)(args).valid).toBe(true);
  const response = await executeTool('spice_optimize', args);
  expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  expect(response.structuredContent).toMatchObject({ evaluations: 1, bestParams: { dRiVe: 0 } });
  expect(args).toEqual(before);
});

it('rejects invalid bounds and malformed or ambiguous sources before evaluation', async () => {
  const base = options();
  const cases: { args: unknown; request: unknown }[] = [];
  for (const bounds of [{ min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }, { min: 1, max: 0 }])
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
  for (const name of ['missing', 'RLoad']) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name }] }, request: base.request });
  const badParams: Record<string, unknown>[] = [
    { waveform: 'sin' }, { points: [] }, { points: [{ time: 0, value: NaN }] },
    { points: [{ time: -1, value: 0 }] }, { points: [{ time: 1, value: 0 }, { time: 0, value: 1 }] },
    { points: [{ time: 0, value: 0, extra: 1 }] }, { repeat: 0.0005 }, { repeat: 0.002 },
    { repeat: -1 }, { repeat: Infinity }, { delay: -1 }, { dc: NaN },
  ];
  for (const bad of badParams) {
    const request = deck(); Object.assign(request.input.document.circuit.components[0].params, bad);
    cases.push({ args: base, request });
  }
  const duplicate = deck(); duplicate.input.document.circuit.components.push(component('V', 'drive', 'out', '0', { waveform: 'pwl' }));
  cases.push({ args: base, request: duplicate }, { args: base, request: { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\n.end' } } });
  for (const entry of cases) {
    let calls = 0;
    await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { calls++; throw new Error('unexpected'); }, () => {}))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
    expect(calls).toBe(0);
    expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request }))
      .toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  }
});
