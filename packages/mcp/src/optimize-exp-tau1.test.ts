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
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'out', { waveform: 'exp', v1: 0, v2: type === 'V' ? 1 : 0.001, td1: 0.0001, tau1: 0.0005, td2: 0.003, tau2: 0.0002, dc: 0 }),
    ...(type === 'V' ? [component('R', 'R1', 'in', 'out', { resistance: 1000 }), component('C', 'C1', 'out', '0', { capacitance: 1e-6 })]
      : [component('R', 'R1', 'out', '0', { resistance: 1000 })]),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.002 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'exp-tau1', name: `${type.toLowerCase()}1`, min: 0.0001, max: 0.0015 }],
  objective: { kind: 'max', signal: 'v(out)', analysis: 0, from: 0.0018, to: 0.0018 }, target: 0.6, tolerance: 0.001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; history: { params: Record<string, number>; value: number; error: number }[] };
async function replay(args: ReturnType<typeof options>, tau1: number): Promise<number> {
  const copy = structuredClone(args.request);
  copy.input.document.circuit.components[0].params.tau1 = tau1;
  const simulation = await simulateProtocolV1(copy as unknown as SimulationRequestV1);
  const measurement = measureResult(simulation, [args.objective]).measurements[0];
  expect(measurement).toHaveProperty('value');
  return (measurement as { value: number }).value;
}
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(expected));

describe('native EXP tau1 optimization', () => {
  it('accepts a native EXP tau1 request', async () => {
    const response = await executeTool('spice_optimize', options());
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  }, 120000);

  it.each(['V', 'I'])('fits and replays every evaluation for a %s EXP transient', async type => {
    const args = options(type);
    const targetTau = 0.0005;
    const [left, target, right, initial] = await Promise.all([args.parameters[0].min, targetTau, args.parameters[0].max, 0.0008].map(tau => replay(args, tau)));
    expect((target - left) * (right - target)).toBeGreaterThan(0);
    args.target = target;
    const before = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(result.evaluations).toBe(result.history.length);
    expect(new Set(result.history.map(entry => entry.params[`${type.toLowerCase()}1`])).size).toBe(result.evaluations);
    const tau = result.bestParams[`${type.toLowerCase()}1`];
    expect(tau).toBeGreaterThanOrEqual(args.parameters[0].min);
    expect(tau).toBeLessThanOrEqual(args.parameters[0].max);
    const achieved = await replay(args, tau);
    close(result.achievedValue, achieved);
    expect(Math.abs(achieved - target)).toBeLessThanOrEqual(args.tolerance);
    expect(Math.abs(achieved - target)).toBeLessThan(Math.abs(initial - target));
    for (const entry of result.history) {
      const value = await replay(args, entry.params[`${type.toLowerCase()}1`]);
      close(entry.value, value);
      close(entry.error, Math.abs(value - target));
    }
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    process.stdout.write(`EXP ${type} targetTau=${targetTau} target=${target} endpoints=${left},${right} midpointError=${Math.abs(initial - target)} fittedTau=${tau} objectiveError=${Math.abs(achieved - target)} evaluations=${result.evaluations}\n`);
  }, 120000);

  it.each(['V', 'I'])('advertises tau1 and changes no other field on %s', async type => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('exp-tau1');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options(type);
    delete args.request.input.document.circuit.components[0].params.tau1;
    const before = structuredClone(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.tau1));
      delete params.tau1;
      expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([args.parameters[0].min, args.parameters[0].max]);
    expect(args.request).toEqual(before);
  });

  it('rejects invalid bounds and source targets before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: 0, max: 1 }, { min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 1, max: Infinity }, { min: -Infinity, max: 1 }, { min: 1, max: NaN }, { min: 1, max: 1 }, { min: 2, max: 1 }]) {
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    }
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'V1' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.waveform = 'sin'; },
      (r: ReturnType<typeof request>) => { delete r.input.document.circuit.components[0].params.v1; },
      ...['v2', 'td1', 'tau1', 'td2', 'tau2', 'dc'].map(key => (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params[key] = Infinity; }),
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

  it('keeps the existing evaluation cap', async () => {
    expect(await executeTool('spice_optimize', { ...options(), maxEvaluations: 101 })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
  });
});
