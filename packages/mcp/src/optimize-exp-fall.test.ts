import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { measureResult } from './measure.js';
import { optimizeProperties, runOptimize } from './optimize.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, `${type}1`, type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { waveform: 'exp', dc: 0, v1: 0, v2: type === 'V' ? 1 : 0.001, td1: 0.0001, tau1: 0.0002, td2: 0.001, tau2: 0.0007 }),
    component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.003 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'exp-tau2', name: `${type.toLowerCase()}1`, min: 0.0002, max: 0.0015 }],
  objective: { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 }, target: 0, tolerance: 0.0001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; history: { value: number; error: number }[] };
async function replay(args: ReturnType<typeof options>, tau2: number): Promise<number> {
  const copy = structuredClone(args.request);
  copy.input.document.circuit.components[0].params.tau2 = tau2;
  const simulation = await simulateProtocolV1(copy as unknown as SimulationRequestV1);
  const measurement = measureResult(simulation, [args.objective]).measurements[0];
  expect(measurement).toHaveProperty('value');
  return (measurement as { value: number }).value;
}

describe('native EXP fall-time optimization', () => {
  it.each(['V', 'I'])('optimizes and replays %s after the fall begins', async type => {
    const args = options(type);
    // Analytic EXP at 2 ms: 1 V amplitude, or 1 mA through 1 kΩ for I.
    // Both delays have passed: rise contribution minus fall contribution.
    args.target = (1 - Math.exp(-(0.002 - 0.0001) / 0.0002)) - (1 - Math.exp(-(0.002 - 0.001) / 0.0007));
    const before = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(new Set(result.history.map(entry => entry.value)).size).toBeGreaterThan(1);
    const tau2 = result.bestParams[`${type.toLowerCase()}1`];
    expect(tau2).toBeGreaterThan(args.parameters[0].min);
    expect(tau2).toBeLessThan(args.parameters[0].max);
    const actual = await replay(args, tau2);
    expect(Math.abs(actual - args.target)).toBeLessThanOrEqual(args.tolerance);
    expect(actual).toBeCloseTo(result.achievedValue, 10);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    process.stdout.write(`EXP ${type} target=${args.target} achieved=${actual} error=${Math.abs(actual - args.target)} tau2=${tau2} evaluations=${result.evaluations} distinct=${new Set(result.history.map(entry => entry.value)).size}\n`);
  }, 120000);

  it.each(['V', 'I'])('advertises tau2 and preserves all other %s fields', async type => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('exp-tau2');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options(type);
    const before = structuredClone(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.tau2));
      params.tau2 = Number(before.input.document.circuit.components[0].params.tau2);
      expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([args.parameters[0].min, args.parameters[0].max]);
    expect(args.request).toEqual(before);
  });

  it('rejects invalid bounds and sources before evaluation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: 0, max: 1 }, { min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 0.1, max: Infinity }, { min: -Infinity, max: 1 }, { min: 0.1, max: NaN }, { min: 1, max: 1 }, { min: 1, max: 0 }]) {
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    }
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'V1' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.waveform = 'sin'; },
      ...['v1', 'v2'].map(key => (r: ReturnType<typeof request>) => { delete r.input.document.circuit.components[0].params[key]; }),
      ...['v1', 'v2', 'dc', 'td1', 'tau1', 'td2', 'tau2'].flatMap(key => [NaN, Infinity, 'bad'].map(value => (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params[key] = value; })),
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.frequency = 1; },
    ]) {
      const r = request(); mutate(r); cases.push({ args: base, request: r });
    }
    cases.push({ args: base, request: { apiVersion: '1', input: { format: 'spice', source: '.end' } } });
    for (const entry of cases) {
      let executions = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(executions).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });

  it('preserves the evaluation cap and cancellation checks', async () => {
    const args = options();
    expect(await executeTool('spice_optimize', { ...args, maxEvaluations: 101 })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
    let executions = 0;
    const cancelled = { code: 'CANCELLED' };
    await expect(runOptimize(args, args.request as unknown as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => { throw cancelled; })).rejects.toEqual(cancelled);
    expect(executions).toBe(0);
  });
});
