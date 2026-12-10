import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { measureResult } from './measure.js';
import { optimizeProperties, runOptimize } from './optimize.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'am', offset: 0.1, carrierAmplitude: 1, modulationAmplitude: 0.4, modulationFrequency: 30, carrierFrequency: 100, delay: 0.0001, modulationPhase: 25, carrierPhase: 20, dc: 0.25 };
type Kind = 'am-carrier-frequency' | 'am-modulation-frequency';
const field = (kind: Kind) => kind === 'am-carrier-frequency' ? 'carrierFrequency' : 'modulationFrequency';
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...waveform, ...(type === 'I' ? { offset: 0.0001, carrierAmplitude: 0.001, modulationAmplitude: 0.0004 } : {}) }),
    component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.003 }],
} } });
const objective = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const targetFor = (kind: Kind) => {
  const t = objective.at - waveform.delay;
  const carrier = kind === 'am-carrier-frequency' ? 110 : waveform.carrierFrequency;
  const modulation = kind === 'am-modulation-frequency' ? 40 : waveform.modulationFrequency;
  return waveform.offset + (waveform.carrierAmplitude + waveform.modulationAmplitude * Math.sin(2 * Math.PI * modulation * t + waveform.modulationPhase * Math.PI / 180)) * Math.sin(2 * Math.PI * carrier * t + waveform.carrierPhase * Math.PI / 180);
};
const options = (kind: Kind, type = 'V') => ({ request: request(type), parameters: [{ kind, name: 'dRiVe', min: kind === 'am-carrier-frequency' ? 105 : 20, max: kind === 'am-carrier-frequency' ? 120 : 60 }], objective, target: targetFor(kind), tolerance: 0.0001, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; history: unknown[] };
function freeze(value: object): void {
  Object.freeze(value);
  for (const child of Object.values(value)) if (child && typeof child === 'object' && !Object.isFrozen(child)) freeze(child);
}

describe('native AM frequency optimization', () => {
  it.each(['am-carrier-frequency', 'am-modulation-frequency'] as Kind[])('advertises %s', kind => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain(kind);
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
  });

  it.each((['am-carrier-frequency', 'am-modulation-frequency'] as Kind[]).flatMap(kind => ['V', 'I'].map(type => [kind, type] as const)))('optimizes %s on %s and matches core at 16 times', async (kind, type) => {
    const args = options(kind, type); const before = structuredClone(args); freeze(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(1e-3);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(result.bestParams.dRiVe).toBeGreaterThanOrEqual(args.parameters[0].min);
    expect(result.bestParams.dRiVe).toBeLessThanOrEqual(args.parameters[0].max);
    expect(Math.abs(result.bestParams.dRiVe - (kind === 'am-carrier-frequency' ? 110 : 40))).toBeLessThan(0.2);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    const captured = new Map<number, SimulationRequestV1>();
    const direct = await runOptimize(args, args.request as unknown as SimulationRequestV1, async (changed, measurements) => {
      if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
      captured.set(Number(changed.input.document.circuit.components[0].params[field(kind)]), changed);
      const simulation = await simulateProtocolV1(changed);
      return { content: [], structuredContent: measureResult(simulation, measurements as unknown[]) };
    }, () => {}) as Result;
    expect(direct).toEqual(result);
    const bestRequest = captured.get(result.bestParams.dRiVe)!;
    expect(bestRequest).toBeDefined();
    const independent = request(type);
    independent.input.document.circuit.components[0].params[field(kind)] = result.bestParams.dRiVe;
    const measurements = Array.from({ length: 16 }, (_, i) => ({ ...objective, at: (i + 1) * 0.000125 }));
    const measured = await executeTool('spice_measure', { request: bestRequest, measurements });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    const actual = (measured.structuredContent as { measurements: { value: number }[] }).measurements;
    const expected = measureResult(await simulateProtocolV1(independent as unknown as SimulationRequestV1), measurements).measurements as { value: number }[];
    expect(actual).toHaveLength(16); expect(expected).toHaveLength(16);
    let maxError = 0;
    for (let i = 0; i < 16; i++) {
      const error = Math.abs(actual[i].value - expected[i].value); maxError = Math.max(maxError, error);
      expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(expected[i].value));
    }
    process.stdout.write(`AM_FREQ ${kind} ${type} target=${args.target} achieved=${result.achievedValue} error=${Math.abs(result.achievedValue - args.target)} best=${result.bestParams.dRiVe} evaluations=${result.evaluations} samples=16 maxError=${maxError}\n`);
  }, 120000);

  it.each(['am-carrier-frequency', 'am-modulation-frequency'] as Kind[])('changes only %s, including omitted defaults', async kind => {
    for (const omitted of [false, true]) for (const type of ['V', 'I']) {
      const args = options(kind, type); const params = args.request.input.document.circuit.components[0].params;
      if (omitted) delete params[field(kind)];
      const before = structuredClone(args.request); freeze(args.request); const seen: number[] = [];
      await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
        if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
        const copy = structuredClone(changed);
        if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
        const changedParams = copy.input.document.circuit.components[0].params;
        seen.push(Number(changedParams[field(kind)]));
        if (omitted) delete changedParams[field(kind)]; else changedParams[field(kind)] = waveform[field(kind)];
        expect(copy).toEqual(before);
        return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
      }, () => {});
      expect(seen).toEqual([args.parameters[0].min, args.parameters[0].max]);
      expect(args.request).toEqual(before);
    }
  });

  it.each(['am-carrier-frequency', 'am-modulation-frequency'] as Kind[])('rejects invalid %s before execution', async kind => {
    const base = options(kind); const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: 0, max: 10 }, { min: -1, max: 10 }, { min: NaN, max: 10 }, { min: 1, max: Infinity }, { min: 1, max: 1 }, { min: 1, max: 0 }])
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    for (const name of ['missing', 'R1']) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'DRIVE' }] }, request: base.request });
    const duplicate = request(); duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[0], name: 'drive' });
    const wrong = request(); wrong.input.document.circuit.components[0].params.waveform = 'sin';
    for (const r of [duplicate, wrong, { apiVersion: '1', input: { format: 'spice', source: '.end' } }]) cases.push({ args: base, request: r });
    for (const entry of cases) {
      let executions = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(executions).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
  });
});