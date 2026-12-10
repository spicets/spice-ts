import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { createMcpServer } from './index.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { measureResult } from './measure.js';
import { optimizeProperties, runOptimize } from './optimize.js';

type Kind = 'am-carrier-phase' | 'am-modulation-phase';
const kinds: Kind[] = ['am-carrier-phase', 'am-modulation-phase'];
const field = (kind: Kind) => kind === 'am-carrier-phase' ? 'carrierPhase' : 'modulationPhase';
const waveform = { waveform: 'am', offset: 0.1, carrierAmplitude: 1, modulationAmplitude: 0.4, modulationFrequency: 30, carrierFrequency: 100, delay: 0.0001, modulationPhase: -25, carrierPhase: -20, dc: 0.25 };
const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) => ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...waveform, ...(type === 'I' ? { offset: 0.0001, carrierAmplitude: 0.001, modulationAmplitude: 0.0004 } : {}) }), component('R', 'R1', 'out', '0', { resistance: 1000 })] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.003 }] } } });
const objective = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
function analytic(time: number, kind: Kind, phase: number): number {
  const t = time - waveform.delay;
  if (t <= 0) return 0;
  const cp = kind === 'am-carrier-phase' ? phase : waveform.carrierPhase;
  const mp = kind === 'am-modulation-phase' ? phase : waveform.modulationPhase;
  return waveform.offset + (waveform.carrierAmplitude + waveform.modulationAmplitude * Math.sin(2 * Math.PI * waveform.modulationFrequency * t + mp * Math.PI / 180)) * Math.sin(2 * Math.PI * waveform.carrierFrequency * t + cp * Math.PI / 180);
}
const options = (kind: Kind, type = 'V') => ({ request: request(type), parameters: [{ kind, name: 'dRiVe', min: -35, max: 5 }], objective, target: analytic(objective.at, kind, -23), tolerance: 1e-7, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; history: { params: Record<string, number>; value: number; error: number }[] };
function freeze(value: object): void { Object.freeze(value); for (const child of Object.values(value)) if (child && typeof child === 'object' && !Object.isFrozen(child)) freeze(child); }

describe('native AM phase optimization', () => {
  it.each(kinds.flatMap(kind => ['V', 'I'].map(type => [kind, type] as const)))('optimizes %s on %s and independently checks the waveform', async (kind, type) => {
    const args = options(kind, type); const before = structuredClone(args); freeze(args);
    // At the objective time both phase arguments remain within (-pi/2, pi/2), and the carrier sine is positive.
    expect(analytic(objective.at, kind, -35)).toBeLessThan(args.target);
    expect(analytic(objective.at, kind, 5)).toBeGreaterThan(args.target);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(1e-6);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(result.history).toHaveLength(result.evaluations);
    const phase = result.bestParams.dRiVe;
    expect(phase).toBeGreaterThanOrEqual(-35); expect(phase).toBeLessThanOrEqual(5);
    expect(result.history.some(h => h.params.dRiVe === phase && h.value === result.achievedValue)).toBe(true);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(result);
    expect(args).toEqual(before);
    const independent = request(type); independent.input.document.circuit.components[0].params[field(kind)] = phase;
    const simulation = await simulateProtocolV1(independent as unknown as SimulationRequestV1);
    const measured = measureResult(simulation, [objective]).measurements as { value: number }[];
    expect(Math.abs(measured[0].value - result.achievedValue)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(measured[0].value));
    const tran = simulation.analyses[0]; if (tran.type !== 'tran') throw new Error('Expected transient');
    const samples = tran.timeS.map((time, i) => ({ time, value: tran.voltagesV.out![i]! })).filter(s => s.time > waveform.delay + 0.00005).filter((_, i) => i % 10 === 0);
    expect(samples.length).toBeGreaterThanOrEqual(12);
    let maxError = 0;
    for (const sample of samples) {
      const expected = analytic(sample.time, kind, phase); const error = Math.abs(sample.value - expected);
      maxError = Math.max(maxError, error); expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(expected));
    }
    process.stdout.write(`AM_PHASE ${kind} ${type} error=${Math.abs(result.achievedValue - args.target)} best=${phase} evaluations=${result.evaluations} samples=${samples.length} waveformMaxError=${maxError}\n`);
  }, 120000);
  it('advertises both kinds and accepts real in-memory MCP calls', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair(); const server = createMcpServer(); const client = new Client({ name: 'am-phase-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_optimize')!;
      expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
      for (const kind of kinds) for (const type of ['V', 'I']) {
        expect(optimizeProperties.parameters.items.properties.kind.enum).toContain(kind);
        expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(options(kind, type)).valid).toBe(true);
        const result = await client.callTool({ name: 'spice_optimize', arguments: options(kind, type) });
        expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      }
    } finally { await client.close(); await server.close(); }
  }, 120000);
  it.each(kinds)('preserves all unselected fields for %s without evaluation leakage', async kind => {
    for (const type of ['V', 'I']) for (const omitted of [false, true]) {
      const args = options(kind, type); if (omitted) delete args.request.input.document.circuit.components[0].params[field(kind)];
      const before = structuredClone(args.request); freeze(args.request); const seen: number[] = [];
      const result = await runOptimize({ ...args, target: 100, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
        const copy = structuredClone(changed); if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
        const params = copy.input.document.circuit.components[0].params; seen.push(Number(params[field(kind)]));
        if (omitted) delete params[field(kind)]; else params[field(kind)] = waveform[field(kind)];
        expect(copy).toEqual(before); return { content: [], structuredContent: { measurements: [{ value: 0 }] } };
      }, () => {}) as Result;
      expect(seen).toEqual([-35, 5]); expect(result.evaluations).toBe(2); expect(args.request).toEqual(before);
    }
  });
  it.each(kinds)('preserves unnormalized degree inputs for %s', async kind => {
    const args = options(kind); const seen: number[] = [];
    await runOptimize({ ...args, parameters: [{ ...args.parameters[0], min: 400, max: 440 }], target: 100, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      seen.push(Number(changed.input.document.circuit.components[0].params[field(kind)]));
      return { content: [], structuredContent: { measurements: [{ value: 0 }] } };
    }, () => {});
    expect(seen).toEqual([400, 440]);
  });
  it.each(kinds)('rejects invalid %s before simulation', async kind => {
    const base = options(kind); const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: NaN, max: 1 }, { min: -1, max: Infinity }, { min: 1, max: 1 }, { min: 1, max: 0 }]) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    for (const name of ['missing', 'R1']) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'DRIVE' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], kind: 'unknown' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], extra: 1 }] }, request: base.request });
    const duplicate = request(); duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[0], name: 'drive' });
    const wrong = request(); wrong.input.document.circuit.components[0].params.waveform = 'sin';
    const extra = request(); extra.input.document.circuit.components[0].params.extra = 1;
    for (const r of [duplicate, wrong, extra, { apiVersion: '1', input: { format: 'spice', source: '.end' } }]) cases.push({ args: base, request: r });
    for (const entry of cases) {
      let executions = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(executions).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
  });
});
