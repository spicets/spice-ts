import { describe, expect, it } from 'vitest';
import { executeTool, MCP_TOOLS } from './server.js';
import { optimizeProperties, runOptimize } from './optimize.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { measureResult } from './measure.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, `${type}1`, type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { waveform: 'pulse', v1: 0, v2: type === 'V' ? 1 : 0.001, delay: 0.0001, rise: 0.00005, fall: 0.00005, width: 0.0005, period: 0.003 }),
    component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.012 }],
} } });
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'pulse-period', name: `${type.toLowerCase()}1`, min: 0.001, max: 0.0025 }],
  objective: { kind: 'avg', signal: 'v(out)', analysis: 0, from: 0, to: 0.012 }, target: 0.36666666666666664, tolerance: 0.001, maxEvaluations: 40 });

describe('native PULSE period optimization', () => {
  it('advertises and accepts pulse-period', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('pulse-period');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    const result = await executeTool('spice_optimize', options());
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  }, 120000);

  it.each(['V', 'I'])('optimizes and independently replays %s', async type => {
    const args = options(type);
    const original = structuredClone(args);
    const simulate = async (period: number) => {
      const independent = request(type);
      independent.input.document.circuit.components[0].params.period = period;
      const result = await simulateProtocolV1(independent as unknown as SimulationRequestV1);
      const measurement = measureResult(result, [args.objective]).measurements[0] as { value: number };
      return { result, value: measurement.value };
    };
    const initial = await simulate(0.003);
    const lower = await simulate(args.parameters[0].min);
    const upper = await simulate(args.parameters[0].max);
    expect(lower.value).toBeGreaterThan(args.target);
    expect(upper.value).toBeLessThan(args.target);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const found = response.structuredContent as unknown as { converged: boolean; evaluations: number; bestParams: Record<string, number>; achievedValue: number };
    expect(found.converged).toBe(true);
    expect(found.evaluations).toBeLessThanOrEqual(40);
    const period = found.bestParams[`${type.toLowerCase()}1`];
    expect(period).toBeGreaterThan(args.parameters[0].min);
    expect(period).toBeLessThan(args.parameters[0].max);
    const replay = await simulate(period);
    expect(Math.abs(replay.value - args.target)).toBeLessThanOrEqual(args.tolerance);
    expect(Math.abs(replay.value - found.achievedValue)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(replay.value));
    expect(Math.abs(replay.value - args.target)).toBeLessThan(Math.abs(initial.value - args.target));
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(original);
    const analysis = replay.result.analyses[0];
    if (analysis.type !== 'tran') throw new Error('expected transient');
    let maxError = 0;
    for (let cycle = 0; cycle < 4; cycle++) for (const phase of [0.000025, 0.0002, 0.000575, 0.0008]) {
      const time = 0.0001 + cycle * period + phase;
      const index = analysis.timeS.findIndex(t => t >= time);
      expect(index).toBeGreaterThan(0);
      const f = (time - analysis.timeS[index - 1]) / (analysis.timeS[index] - analysis.timeS[index - 1]);
      const v = analysis.voltagesV.out!;
      const actual = v[index - 1] + f * (v[index] - v[index - 1]);
      const expected = phase < 0.00005 ? phase / 0.00005 : phase < 0.00055 ? 1 : phase < 0.0006 ? (0.0006 - phase) / 0.00005 : 0;
      maxError = Math.max(maxError, Math.abs(actual - expected));
    }
    process.stdout.write(`PULSE ${type} target=${args.target} initial=${initial.value} final=${found.achievedValue} replay=${replay.value} period=${period} evaluations=${found.evaluations} samples=16 waveformMaxError=${maxError}\n`);
    expect(maxError).toBeLessThan(0.02);
  }, 120000);

  it('accepts through the actual MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'pulse-period-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_optimize')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(options()).valid).toBe(true);
      expect((await client.callTool({ name: 'spice_optimize', arguments: options() })).isError).not.toBe(true);
    } finally { await client.close(); await server.close(); }
  }, 120000);

  it.each(['V', 'I'])('only changes period for frozen %s candidates, including omitted fields', async type => {
    for (const omit of [false, true]) {
      const args = options(type); const params = args.request.input.document.circuit.components[0].params;
      params.dc = 0.1; params.width = 0.004;
      if (omit) { delete params.period; delete params.delay; delete params.rise; }
      const before = structuredClone(args.request);
      const freeze = (x: unknown): void => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.values(x).forEach(freeze); Object.freeze(x); } };
      freeze(args);
      const seen: number[] = [];
      const result = await runOptimize({ ...args, maxEvaluations: 4 }, args.request as unknown as SimulationRequestV1, async changed => {
        if (changed.input.format !== 'spice-ts') throw new Error('expected native');
        const copy = structuredClone(changed) as typeof args.request;
        const p = copy.input.document.circuit.components[0].params;
        seen.push(Number(p.period));
        if (omit) delete p.period; else p.period = before.input.document.circuit.components[0].params.period;
        expect(copy).toEqual(before);
        return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
      }, () => {}) as { converged: boolean; evaluations: number; history: { error: number }[]; achievedValue: number };
      expect(result.converged).toBe(false); expect(result.evaluations).toBe(4);
      expect(result.achievedValue).toBe(100);
      expect(seen).toHaveLength(4);
      expect(seen.every(v => v >= args.parameters[0].min && v <= args.parameters[0].max)).toBe(true);
      expect(args.request).toEqual(before);
    }
  });

  it('replaces an omitted period before native simulation; other absent timings follow the core contract', async () => {
    const args = options();
    delete args.request.input.document.circuit.components[0].params.period;
    const result = await executeTool('spice_optimize', args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    const missingRise = request();
    delete missingRise.input.document.circuit.components[0].params.rise;
    // Core's native PULSE adapter requires numeric timing fields; it does not apply SPICE defaults.
    await expect(simulateProtocolV1(missingRise as unknown as SimulationRequestV1)).rejects.toThrow("Native component parameter 'rise' must be a number");
  }, 120000);

  it('rejects invalid requests without simulation and accepts equal positive bounds', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: 0, max: 1 }, { min: -1, max: 1 }, { min: NaN, max: 1 }, { min: 1, max: Infinity }, { min: 2, max: 1 }])
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    for (const name of ['missing', 'R1']) cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], kind: 'unknown' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params.waveform = 'sin'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'v1' }); },
    ]) { const r = request(); mutate(r); cases.push({ args: base, request: r }); }
    cases.push({ args: base, request: { apiVersion: '1', input: { format: 'spice', source: '.end' } } });
    for (const entry of cases) {
      let calls = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { calls++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(calls).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    let calls = 0;
    await runOptimize({ ...base, parameters: [{ ...base.parameters[0], max: base.parameters[0].min }] }, base.request as unknown as SimulationRequestV1, async () => { calls++; return { content: [], structuredContent: { measurements: [{ value: 0 }] } }; }, () => {});
    expect(calls).toBe(1);
  });
});
