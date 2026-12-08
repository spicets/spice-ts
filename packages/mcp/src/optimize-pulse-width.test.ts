import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { measureResult } from './measure.js';
import { optimizeProperties, runOptimize } from './optimize.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'out', { waveform: 'pulse', v1: 0, v2: type === 'V' ? 1 : 0.001, delay: 0.0001, rise: 0.00005, fall: 0.00005, width: 0.0005, period: 0.003 }),
    ...(type === 'V' ? [component('R', 'R1', 'in', 'out', { resistance: 1000 }), component('C', 'C1', 'out', '0', { capacitance: 1e-6 })]
      : [component('R', 'R1', 'out', '0', { resistance: 1000 })]),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.003 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'pulse-width', name: `${type.toLowerCase()}1`, min: 0.0002, max: 0.002 }],
  objective: { kind: 'avg', signal: 'v(out)', analysis: 0, from: 0, to: 0.003 }, target: 0.3, tolerance: 0.001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; history: { error: number }[] };
async function replay(args: ReturnType<typeof options>, width: number): Promise<number> {
  const copy = structuredClone(args.request);
  copy.input.document.circuit.components[0].params.width = width;
  const simulation = await simulateProtocolV1(copy as unknown as SimulationRequestV1);
  const measurement = measureResult(simulation, [args.objective]).measurements[0];
  expect(measurement).toHaveProperty('value');
  return (measurement as { value: number }).value;
}

describe('native PULSE width optimization', () => {
  it('accepts a native pulse-width request', async () => {
    const response = await executeTool('spice_optimize', options());
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  }, 120000);

  it.each([{ type: 'V', target: 0.3 }, { type: 'I', target: 0.4 }])('optimizes and replays $type transient mean', async ({ type, target }) => {
    const args = options(type);
    args.target = target;
    const before = structuredClone(args);
    const initial = await replay(args, args.request.input.document.circuit.components[0].params.width as number);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    const width = result.bestParams[`${type.toLowerCase()}1`];
    expect(width).toBeGreaterThanOrEqual(args.parameters[0].min);
    expect(width).toBeLessThanOrEqual(args.parameters[0].max);
    const actual = await replay(args, width);
    expect(Math.abs(actual - target)).toBeLessThanOrEqual(args.tolerance);
    expect(Math.abs(actual - result.achievedValue)).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(actual));
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    process.stdout.write(`PULSE ${type} target=${target} initial=${initial} initialError=${Math.abs(initial - target)} final=${result.achievedValue} replay=${actual} finalError=${Math.abs(actual - target)} width=${width} evaluations=${result.evaluations}\n`);
  }, 120000);

  it.each(['V', 'I'])('advertises width and changes only width on %s including beyond period', async type => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('pulse-width');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options(type);
    args.parameters[0].min = 0;
    args.parameters[0].max = 0.004;
    delete args.request.input.document.circuit.components[0].params.width;
    const before = structuredClone(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.width));
      delete params.width;
      expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([0, 0.004]);
    expect(args.request).toEqual(before);
  });

  it('rejects invalid bounds and malformed sources before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }, { min: -Infinity, max: 1 }, { min: 0, max: NaN }, { min: 1, max: 1 }, { min: 1, max: 0 }]) {
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    }
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'V1' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.waveform = 'sin'; },
      (r: ReturnType<typeof request>) => { delete r.input.document.circuit.components[0].params.v1; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.v2 = Infinity; },
      ...['delay', 'rise', 'fall', 'width', 'period'].flatMap(key => [-1, NaN, Infinity].map(value => (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params[key] = value; })),
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.extra = 1; },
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

  it('enforces the existing resource cap', async () => {
    expect(await executeTool('spice_optimize', { ...options(), maxEvaluations: 101 })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
  });
});
