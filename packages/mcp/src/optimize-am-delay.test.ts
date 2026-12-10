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

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'am', offset: 0.1, carrierAmplitude: 1, modulationAmplitude: 0.2, modulationFrequency: 30, carrierFrequency: 100, delay: 0.0001, modulationPhase: 25, carrierPhase: 20, dc: 0.25 };
const request = (type = 'V', delay = waveform.delay) => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...waveform, delay, ...(type === 'I' ? { offset: 0.0001, carrierAmplitude: 0.001, modulationAmplitude: 0.0002 } : {}) }),
    component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.003 }],
} } });
const objective = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'am-delay', name: 'dRiVe', min: 0, max: 0.001 }], objective, target: analytic(type, 0.002, 0.0006), tolerance: 0.0001, maxEvaluations: 40 });
function analytic(type: string, time: number, delay: number): number {
  const t = time - delay;
  if (t <= 0) return 0;
  const scale = type === 'V' ? 1 : 0.001;
  return (0.1 * scale + (1 * scale + 0.2 * scale * Math.sin(2 * Math.PI * 30 * t + 25 * Math.PI / 180)) * Math.sin(2 * Math.PI * 100 * t + 20 * Math.PI / 180)) * (type === 'V' ? 1 : 1000);
}
type Result = { bestParams: Record<string, number>; achievedValue: number; converged: boolean; evaluations: number; history: { value: number; error: number }[]; error?: { code: string } };
async function replay(type: string, delay: number, at = objective.at): Promise<number> {
  const simulation = await simulateProtocolV1(request(type, delay) as unknown as SimulationRequestV1);
  const measurement = measureResult(simulation, [{ ...objective, at }]).measurements[0];
  expect(measurement).toHaveProperty('value');
  return (measurement as { value: number }).value;
}
function freeze(value: object): void {
  Object.freeze(value);
  for (const child of Object.values(value)) if (child && typeof child === 'object' && !Object.isFrozen(child)) freeze(child);
}

describe('native AM delay optimization', () => {
  it.each(['V', 'I'])('optimizes and replays monotonic %s resistive transient', async type => {
    const args = options(type);
    const initial = await replay(type, waveform.delay);
    // Across this bracket, both sine arguments are in (0, pi/2), so the
    // positive carrier and modulation terms increase with time after delay.
    const left = await replay(type, 0); const right = await replay(type, 0.001);
    expect(left).toBeGreaterThan(args.target); expect(args.target).toBeGreaterThan(right);
    const before = structuredClone(args); freeze(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    const delay = result.bestParams.dRiVe;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(1e-3);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThan(Math.abs(initial - args.target));
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(delay).toBeGreaterThanOrEqual(0); expect(delay).toBeLessThanOrEqual(0.001);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    const actual = await replay(type, delay);
    expect(Math.abs(actual - result.achievedValue)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(actual));
    let maxError = 0;
    for (let i = 1; i <= 16; i++) {
      const at = i * 0.000125;
      maxError = Math.max(maxError, Math.abs(await replay(type, 0.0007, at) - analytic(type, at, 0.0007)));
    }
    expect(maxError).toBeLessThan(1e-5);
    process.stdout.write(`AM_DELAY ${type} target=${args.target} initial=${initial} achieved=${result.achievedValue} replay=${actual} delay=${delay} evaluations=${result.evaluations} samples=16 waveformMaxError=${maxError}\n`);
  }, 120000);

  it('advertises schema and accepts an in-memory MCP call', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('am-delay');
    expect(optimizeProperties.parameters.items.properties.kind.default).toBe('param');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'am-delay-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_optimize')!;
      expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(options()).valid).toBe(true);
      const result = await client.callTool({ name: 'spice_optimize', arguments: options() });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    } finally { await client.close(); await server.close(); }
  }, 120000);

  it('changes only delay, respects bounds and preserves omitted fields', async () => {
    for (const omitted of [false, true]) {
      const args = options();
      if (omitted) args.request.input.document.circuit.components[0].params = { waveform: 'am', offset: 0, carrierAmplitude: 1 };
      const before = structuredClone(args.request); freeze(args.request);
      const seen: number[] = [];
      const result = await runOptimize({ ...args, maxEvaluations: 5, target: 100 }, args.request as unknown as SimulationRequestV1, async changed => {
        if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
        const copy = structuredClone(changed);
        if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
        const params = copy.input.document.circuit.components[0].params!;
        const delay = Number(params.delay); seen.push(delay);
        expect(delay).toBeGreaterThanOrEqual(0); expect(delay).toBeLessThanOrEqual(0.001);
        if (omitted) delete params.delay; else params.delay = waveform.delay;
        expect(copy).toEqual(before);
        return { content: [], structuredContent: { measurements: [{ value: delay }] } };
      }, () => {}) as Result;
      expect(seen.length).toBeLessThanOrEqual(5); expect(result.evaluations).toBe(seen.length);
      expect(args.request).toEqual(before);
    }
  });

  it('accepts fixed zero delay and an omitted nominal delay', async () => {
    const args = options();
    delete args.request.input.document.circuit.components[0].params.delay;
    const result = await executeTool('spice_optimize', { ...args, parameters: [{ ...args.parameters[0], min: 0, max: 0 }], maxEvaluations: 2 });
    expect(result.structuredContent).toMatchObject({ evaluations: 1, bestParams: { dRiVe: 0 } });
    const omitted = await simulateProtocolV1(args.request as unknown as SimulationRequestV1);
    const measured = measureResult(omitted, [objective]).measurements[0] as { value: number };
    expect(measured.value).toBeCloseTo(await replay('V', 0), 12);
    const fixed = await executeTool('spice_optimize', { ...args, parameters: [{ ...args.parameters[0], min: 0.0004, max: 0.0004 }] });
    expect(fixed.structuredContent).toMatchObject({ evaluations: 1, bestParams: { dRiVe: 0.0004 } });
  });

  it('rejects invalid requests before simulation', async () => {
    const base = options(); const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 0, max: Infinity }, { min: 1, max: 0 }, { min: 0, max: NaN }])
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    for (const name of ['missing', 'R1']) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'DRIVE' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], kind: 'unknown' }] }, request: base.request });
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

  it('reports the honest best value when a bounded target is unattainable', async () => {
    const args = { ...options(), target: 20, maxEvaluations: 12 };
    const response = await executeTool('spice_optimize', args);
    const result = response.structuredContent as unknown as Result;
    expect(response.isError).toBe(true); expect(result.converged).toBe(false);
    expect(result.error?.code).toBe('TARGET_NOT_REACHED');
    expect(result.evaluations).toBeLessThanOrEqual(12);
    expect(Math.abs(result.achievedValue - args.target)).toBe(Math.min(...result.history.map(h => h.error)));
    expect(await replay('V', result.bestParams.dRiVe)).toBeCloseTo(result.achievedValue, 9);
  }, 120000);
});
