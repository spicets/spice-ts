import { describe, expect, it } from 'vitest';
import { executeTool, MCP_TOOLS } from './server.js';
import { optimizeProperties, runOptimize } from './optimize.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'sin', offset: type === 'V' ? 1 : 0, amplitude: 1, frequency: 100, delay: 0.0001, damping: 0, phase: 20 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }), component('R', 'R2', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00005, stopTime: 0.03 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'sin-source', name: `${type.toLowerCase()}1`, min: 0, max: type === 'V' ? 10 : 0.01 }],
  objective: { kind: 'rms', signal: 'v(out)', analysis: 0, from: 0.01, to: 0.03 }, target: 2, tolerance: 0.001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; evaluations: number; history: { params: Record<string, number>; value: number; error: number }[] };

describe('native SIN amplitude optimization', () => {
  it.each(['V', 'I'])('optimizes %s amplitude and replays the best transient', async type => {
    const args = options(type);
    const before = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    const name = `${type.toLowerCase()}1`;
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(1e-3);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(result.bestParams[name]).toBeGreaterThanOrEqual(0);
    expect(result.bestParams[name]).toBeLessThanOrEqual(args.parameters[0].max);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    const replay = structuredClone(args.request);
    replay.input.document.circuit.components[0].params.amplitude = result.bestParams[name];
    const measured = await executeTool('spice_measure', { request: replay, measurements: [args.objective] });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    const value = (measured.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
    expect(value).toBe(result.achievedValue);
    process.stdout.write(`SIN ${type}: amplitude=${result.bestParams[name]} RMS=${value} residual=${Math.abs(value - args.target)} evaluations=${result.evaluations}\n`);
  }, 120000);

  it('advertises the kind and preserves every other field at each evaluation', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('sin-source');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options();
    const before = structuredClone(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.amplitude));
      params.amplitude = 1;
      expect(copy).toEqual(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([0, 10]);
    expect(args.request).toEqual(before);
  });

  it('rejects invalid targets, bounds and source fields before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: -1, max: 10 }, { min: NaN, max: 10 }, { min: 0, max: Infinity }, { min: 0, max: 0 }]) {
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    }
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'V1' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
      ...[{ waveform: 'dc', dc: 1 }, { waveform: 'sin' }, { waveform: 'sin', offset: NaN, amplitude: 1, frequency: 100 },
        { waveform: 'sin', offset: 0, amplitude: -1, frequency: 100 }, { waveform: 'sin', offset: 0, amplitude: Infinity, frequency: 100 },
        { waveform: 'sin', offset: 0, amplitude: 1, frequency: 0 }, { waveform: 'sin', offset: 0, amplitude: 1, frequency: Infinity },
        ...[{ delay: -1 }, { damping: -1 }, { phase: NaN }, { dc: 1 }].map(extra => ({ waveform: 'sin', offset: 0, amplitude: 1, frequency: 100, ...extra }))].map(params =>
        (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params = params; }),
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
});
