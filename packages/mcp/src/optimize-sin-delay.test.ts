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
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'out', { waveform: 'sin', offset: 0, amplitude: type === 'V' ? 1 : 0.001, frequency: 100, delay: 0.0001, damping: 4, phase: 20 }),
    ...(type === 'V' ? [component('R', 'R1', 'in', 'out', { resistance: 1000 }), component('C', 'C1', 'out', '0', { capacitance: 1e-6 })]
      : [component('R', 'R1', 'out', '0', { resistance: 1000 }), component('L', 'L1', 'out', '0', { inductance: 1 })]),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.002 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'sin-delay', name: `${type.toLowerCase()}1`, min: 0, max: 0.001 }],
  objective: { kind: 'max', signal: 'v(out)', analysis: 0, from: 0.0018, to: 0.002 }, target: 0, tolerance: 0.0001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; error?: { code: string } };

async function replay(args: ReturnType<typeof options>, delay: number): Promise<number> {
  const copy = structuredClone(args.request);
  copy.input.document.circuit.components[0].params.delay = delay;
  const simulation = await simulateProtocolV1(copy as unknown as SimulationRequestV1);
  const measurement = measureResult(simulation, [args.objective]).measurements[0];
  expect(measurement).toHaveProperty('value');
  return (measurement as { value: number }).value;
}

describe('native SIN delay optimization', () => {
  it.each(['V', 'I'])('optimizes and independently replays a real %s transient', async type => {
    const args = options(type);
    const [left, target, right] = await Promise.all([0, 0.0005, 0.001].map(delay => replay(args, delay)));
    expect((target - left) * (right - target)).toBeGreaterThan(0);
    args.target = target;
    const original = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(args.tolerance);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    const delay = result.bestParams[`${type.toLowerCase()}1`];
    expect(delay).toBeGreaterThanOrEqual(0);
    expect(delay).toBeLessThanOrEqual(0.001);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(original);
    const reference = await replay(args, delay);
    const discrepancy = Math.abs(result.achievedValue - reference);
    expect(discrepancy).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(reference));
    process.stdout.write(`PARITY ${type} delay=${delay} target=${target} optimizer=${result.achievedValue} replay=${reference} discrepancy=${discrepancy} evaluations=${result.evaluations} endpoints=${left},${right}\n`);
  }, 120000);

  it('advertises delay, preserves all other fields and accepts missing nominal delay', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('sin-delay');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options();
    delete args.request.input.document.circuit.components[0].params.delay;
    const before = structuredClone(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.delay));
      delete params.delay;
      expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([0, 0.001]);
    expect(args.request).toEqual(before);
  });

  it('rejects invalid bounds, nominal delays and targets before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }, { min: 1, max: 1 }, { min: 1, max: 0 }, { min: 0, max: NaN }]) {
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    }
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'V1' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
      ...[-1, NaN, Infinity].map(delay => (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.delay = delay; }),
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params = { waveform: 'dc', dc: 1 }; },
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

  it.each([{ target: 20, maxEvaluations: 12 }, { target: 0.4, maxEvaluations: 1 }])('reports an unreached target within budget %#', async overrides => {
    const args = { ...options(), ...overrides };
    const response = await executeTool('spice_optimize', args);
    expect(response.isError).toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(false);
    expect(result.error?.code).toBe('TARGET_NOT_REACHED');
    expect(result.evaluations).toBe(args.maxEvaluations);
  }, 120000);
});
