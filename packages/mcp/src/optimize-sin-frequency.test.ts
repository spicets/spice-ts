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
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'out', { waveform: 'sin', offset: 0, amplitude: type === 'V' ? 1 : 0.001, frequency: 100, delay: 0.0001, damping: 0, phase: 20 }),
    ...(type === 'V' ? [component('R', 'R1', 'in', 'out', { resistance: 1000 }), component('C', 'C1', 'out', '0', { capacitance: 1e-6 })]
      : [component('R', 'R1', 'out', '0', { resistance: 1000 }), component('L', 'L1', 'out', '0', { inductance: 1 })]),
  ] }, analyses: [{ type: 'tran', timestep: 0.00005, stopTime: 0.04 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'sin-frequency', name: `${type.toLowerCase()}1`, min: 50, max: 500 }],
  objective: { kind: 'rms', signal: 'v(out)', analysis: 0, from: 0.02, to: 0.04 }, target: type === 'V' ? 0.4 : 0.42, tolerance: 0.004, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; error?: { code: string } };

describe('native SIN frequency optimization', () => {
  it.each(['V', 'I'])('optimizes and independently replays a real %s transient', async type => {
    const args = options(type);
    const original = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(args.tolerance);
    expect(args.tolerance).toBeLessThanOrEqual(args.target * 0.01);
    expect(result.evaluations).toBeLessThanOrEqual(args.maxEvaluations);
    const frequency = result.bestParams[`${type.toLowerCase()}1`];
    expect(frequency).toBeGreaterThanOrEqual(50);
    expect(frequency).toBeLessThanOrEqual(500);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(original);
    const replay = structuredClone(args.request);
    replay.input.document.circuit.components[0].params.frequency = frequency;
    const simulation = await simulateProtocolV1(replay as unknown as SimulationRequestV1);
    const measurement = measureResult(simulation, [args.objective]).measurements[0];
    expect(measurement).toHaveProperty('value');
    const reference = (measurement as { value: number }).value;
    const discrepancy = Math.abs(result.achievedValue - reference);
    expect(discrepancy).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(reference));
    process.stdout.write(`PARITY ${type} frequency=${frequency} optimizer=${result.achievedValue} replay=${reference} discrepancy=${discrepancy} evaluations=${result.evaluations}\n`);
  }, 120000);

  it('advertises the kind and changes only frequency at each evaluation', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('sin-frequency');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options();
    const before = structuredClone(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.frequency));
      params.frequency = 100;
      expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([50, 500]);
    expect(args.request).toEqual(before);
  });

  it('rejects invalid bounds, nominal frequencies and targets before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: 0, max: 10 }, { min: -1, max: 10 }, { min: NaN, max: 10 }, { min: 1, max: Infinity }, { min: 1, max: 1 }, { min: 1, max: -1 }]) {
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    }
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'V1' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
      ...[0, -1, NaN, Infinity].map(frequency => (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.frequency = frequency; }),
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
    expect(response.isError, JSON.stringify(response.structuredContent)).toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(false);
    expect(result.error?.code).toBe('TARGET_NOT_REACHED');
    expect(result.evaluations).toBe(args.maxEvaluations);
  }, 120000);
});
