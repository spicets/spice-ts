import { describe, expect, it } from 'vitest';
import type { SimulationRequestV1, SimulationResultV1 } from '@spice-ts/core/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { createMcpServer } from './index.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { optimizeProperties, runOptimize } from './optimize.js';

const waveform = { waveform: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 40, signalFrequency: 30, modulationIndex: 0.4, delay: 0.0001, signalPhase: -25, carrierPhase: -40, dc: 0.25 };
const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...waveform, amplitude: type === 'V' ? 1 : 0.001 }),
    component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.001 }],
} } });
const analytic = (time: number, delay: number) => {
  const t = time - delay;
  if (t <= 0) return 0;
  return Math.sin(2 * Math.PI * 40 * t - 40 * Math.PI / 180 + 0.4 * Math.sin(2 * Math.PI * 30 * t - 25 * Math.PI / 180));
};
const objective = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.001 };
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'sffm-delay', name: 'dRiVe', min: 0, max: 0.0004 }], objective, target: analytic(objective.at, 0.0002), tolerance: 1e-5, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; evaluations: number; converged: boolean };

describe('native SFFM delay optimization', () => {
  it.each(['V', 'I'])('recovers %s delay and matches independent analytic replay', async type => {
    const args = options(type); const before = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(args.tolerance);
    const delay = result.bestParams.dRiVe;
    expect(Math.abs(delay - 0.0002)).toBeLessThanOrEqual(0.000002);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(args).toEqual(before);
    const replay = structuredClone(args.request); replay.input.document.circuit.components[0].params.delay = delay;
    const simulation = await executeTool('spice_simulate', { request: replay });
    expect(simulation.isError).not.toBe(true);
    const analysis = (simulation.structuredContent as unknown as SimulationResultV1).analyses[0];
    if (analysis.type !== 'tran') throw new Error('Expected transient');
    const samples = analysis.timeS.length;
    expect(samples).toBeLessThanOrEqual(1000);
    const times = [0.0001, ...Array.from({ length: 18 }, (_, i) => (i + 8) * 0.00004)];
    const measured = await executeTool('spice_measure', { request: replay, measurements: times.map(at => ({ ...objective, at })) });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    const values = (measured.structuredContent as { measurements: { value: number }[] }).measurements;
    expect(values).toHaveLength(times.length);
    const maxError = Math.max(...values.map((value, i) => Math.abs(value.value - analytic(times[i], delay))));
    expect(maxError).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(values[18].value - result.achievedValue)).toBeLessThanOrEqual(1e-6);
    process.stdout.write(`SFFM_DELAY ${type} planted=0.0002 recovered=${delay} evaluations=${result.evaluations} samples=${samples} analyticPoints=${times.length} maxError=${maxError} objectiveReplayError=${Math.abs(values[18].value - result.achievedValue)}\n`);
  });

  it('advertises the kind and accepts in-memory MCP calls', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('sffm-delay');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'sffm-delay-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_optimize')!;
      const args = options();
      args.parameters[0].min = 0.0002; args.parameters[0].max = 0.0002;
      expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid).toBe(true);
      const result = await client.callTool({ name: 'spice_optimize', arguments: args });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    } finally { await client.close(); await server.close(); }
  });

  it('only changes delay and respects evaluation and cancellation caps', async () => {
    const args = options(); const before = structuredClone(args.request); const seen: number[] = [];
    const run = (check: () => void) => runOptimize({ ...args, target: 100, maxEvaluations: 5 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed); if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params; seen.push(Number(params.delay));
      params.delay = waveform.delay; expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 0 }] } };
    }, check);
    const result = await run(() => {}) as Result;
    expect(result.evaluations).toBe(5); expect(seen).toHaveLength(5); expect(args.request).toEqual(before);
    expect(seen.every(x => x >= 0 && x <= 0.0004)).toBe(true);
    const cancellation = new Error('cancelled');
    await expect(run(() => { throw cancellation; })).rejects.toBe(cancellation);
    expect(seen).toHaveLength(5);
    expect(await executeTool('spice_optimize', { ...args, maxEvaluations: 101 })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
  });

  it('accepts a fixed zero delay with an omitted nominal delay', async () => {
    const args = options();
    const params: Partial<typeof waveform> = args.request.input.document.circuit.components[0].params;
    delete params.delay;
    const response = await executeTool('spice_optimize', { ...args, parameters: [{ ...args.parameters[0], min: 0, max: 0 }] });
    expect(response.structuredContent).toMatchObject({ evaluations: 1, bestParams: { dRiVe: 0 } });
    expect(params.delay).toBeUndefined();
  });

  it('rejects invalid bounds and source targets with structured errors', async () => {
    const base = options(); const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }, { min: 1, max: 0 }])
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    for (const name of ['missing', 'R1']) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name }] }, request: base.request });
    const wrong = request(); wrong.input.document.circuit.components[0].params.waveform = 'sin'; cases.push({ args: base, request: wrong });
    for (const entry of cases) {
      let executions = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(executions).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
  });
});
