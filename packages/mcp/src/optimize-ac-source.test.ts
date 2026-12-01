import { describe, expect, it } from 'vitest';
import { executeTool, MCP_TOOLS } from './server.js';
import { optimizeProperties, runOptimize } from './optimize.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [],
  circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'ac', dc: 2, magnitude: 2, phase: 30 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }),
    component('R', 'R2', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'ac', variation: 'lin', points: 2, startFreq: 100, stopFreq: 200 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'ac-source', name: `${type.toLowerCase()}1`, min: 0, max: 10 }],
  objective: { kind: 'at', signal: 'mag(v(out))', analysis: 0, at: 100 }, target: 2.5, tolerance: 0.0001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; evaluations: number; history: { params: Record<string, number>; value: number; error: number }[] };

describe('AC source magnitude optimization', () => {
  it('optimizes a native voltage divider through the public tool', async () => {
    const args = options();
    const before = JSON.stringify(args.request);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(Math.abs(result.achievedValue - 2.5)).toBeLessThanOrEqual(1e-4);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(result.bestParams.v1).toBeGreaterThanOrEqual(0);
    expect(result.bestParams.v1).toBeLessThanOrEqual(10);
    for (const entry of result.history) expect([entry.params.v1, entry.value, entry.error].every(Number.isFinite)).toBe(true);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(JSON.stringify(args.request)).toBe(before);
  }, 120000);

  it('optimizes a native current excitation into a resistive load', async () => {
    const args = options('I');
    args.parameters[0].max = 0.01;
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(Math.abs(result.achievedValue - 2.5)).toBeLessThanOrEqual(1e-4);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    for (const entry of result.history) expect([entry.params.i1, entry.value, entry.error].every(Number.isFinite)).toBe(true);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
  }, 120000);

  it('advertises the kind and changes only magnitude on every evaluation', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('ac-source');
    const schema = MCP_TOOLS.find(tool => tool.name === 'spice_optimize')?.inputSchema;
    expect(schema?.properties?.parameters).toEqual(optimizeProperties.parameters);
    const args = options();
    args.request.input.document.circuit.components.push(component('I', 'I2', '0', 'out', { waveform: 'ac', dc: 3, magnitude: 4, phase: 45 }));
    const before = JSON.stringify(args.request);
    const seen: number[] = [];
    await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      expect(changed.input.format).toBe('spice-ts');
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      const copy = structuredClone(changed);
      if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
      const params = copy.input.document.circuit.components[0].params;
      seen.push(Number(params.magnitude));
      params.magnitude = 2;
      expect(JSON.stringify(copy)).toBe(before);
      return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
    }, () => {});
    expect(seen).toEqual([0, 10]);
    expect(JSON.stringify(args.request)).toBe(before);
  });

  it('rejects invalid bounds, names, source types and shapes before simulation', async () => {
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
      ...[{ waveform: 'dc', dc: 1 }, { waveform: 'ac' }, { waveform: 'ac', magnitude: -1 }, { waveform: 'ac', magnitude: Infinity }, { waveform: 'ac', magnitude: 1, dc: NaN }, { waveform: 'ac', magnitude: 1, phase: Infinity }, { waveform: 'ac', magnitude: 1, distortionF1: 1 }].map(params =>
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
