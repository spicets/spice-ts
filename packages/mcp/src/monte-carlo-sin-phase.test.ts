import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import { executeTool } from './server.js';
import { runMonteCarlo } from './monte-carlo.js';
import { measureResult } from './measure.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'sin', offset: 0.1, amplitude: 2, frequency: 100, delay: 0.0001, damping: 100, phase: 30 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }),
    type === 'V' ? component('C', 'C1', 'out', '0', { capacitance: 1e-6 }) : component('L', 'L1', 'out', '0', { inductance: 0.1 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00005, stopTime: 0.005 }],
} } });
const measurements = [{ kind: 'at', signal: 'v(out)', analysis: 0, at: 0.004 }];
const options = (type = 'V', distribution = 'uniform', sigma = 0.1, seed = 123) => ({ request: request(type), runs: 4, seed, tolerances: [{ element: `${type.toLowerCase()}1`, quantity: 'sinPhase', sigma, distribution }], measurements });

describe('native SIN phase Monte Carlo', () => {
  it('accepts phase through the real public tool', async () => {
    const result = await executeTool('spice_monte_carlo', options());
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].flatMap(distribution => [0, 0.1].map(sigma => [type, distribution, sigma] as const))))('replays every %s %s phase at sigma %s', async (type, distribution, sigma) => {
    const args = options(type, distribution, sigma);
    const original = structuredClone(args);
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const phases: number[] = []; const values: number[] = []; let maxError = 0;
    const capture = async (changed: Parameters<typeof runMonteCarlo>[1], list: unknown[]) => {
      if (changed.input.format !== 'spice-ts') throw new Error('native input required');
      const copy = structuredClone(changed) as typeof args.request;
      const phase = copy.input.document.circuit.components[0].params.phase as number;
      phases.push(phase);
      copy.input.document.circuit.components[0].params.phase = 30;
      expect(copy).toEqual(original.request);
      const explicit = request(type); explicit.input.document.circuit.components[0].params.phase = phase;
      const direct = await simulateProtocolV1(explicit as Parameters<typeof simulateProtocolV1>[0]);
      const measured = measureResult(direct, list).measurements[0];
      if (!('value' in measured)) throw new Error('measurement failed');
      values.push(measured.value);
      const response = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
      const observed = (response.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
      const error = Math.abs(observed - measured.value); maxError = Math.max(maxError, error);
      expect(error).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(measured.value));
      return response;
    };
    const result = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], capture, () => {});
    expect(result).toEqual(actual.structuredContent);
    expect(args).toEqual(original);
    expect(new Set(phases).size).toBe(sigma ? args.runs : 1);
    const samePhases = [...phases]; phases.length = 0;
    const expectedPhases = sigma === 0 ? [30, 30, 30, 30] : distribution === 'uniform'
      ? [32.985206438375855, 26.659326740010474, 29.951317395061633, 27.20823162370445]
      : [30.90064727086404, 30.41549423963197, 32.099097128349236, 31.465634610530238];
    samePhases.forEach((phase, index) => expect(phase).toBeCloseTo(expectedPhases[index], 12));
    await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], capture, () => {});
    expect(phases).toEqual(samePhases);
    if (sigma) {
      phases.length = 0;
      await runMonteCarlo({ ...args, seed: 124 }, args.request as Parameters<typeof runMonteCarlo>[1], capture, () => {});
      expect(phases).not.toEqual(samePhases);
    }
    const samples = values.slice(0, args.runs).sort((a, b) => a - b);
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const std = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / (samples.length - 1));
    const percentile = (p: number) => { const i = (samples.length - 1) * p; return samples[Math.floor(i)] * (1 - i % 1) + samples[Math.ceil(i)] * (i % 1); };
    const stats = result.statistics[0]; expect(stats.count).toBe(args.runs); expect(stats.unit).toBe('V');
    for (const [key, value] of Object.entries({ mean, std, min: samples[0], max: samples.at(-1)!, p5: percentile(0.05), p95: percentile(0.95) })) {
      expect(Math.abs((stats[key as keyof typeof stats] as number) - value)).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(value));
    }
    process.stdout.write(`SIN phase ${type} ${distribution} sigma=${sigma} runs=${args.runs} maxError=${maxError} phases=${samePhases.join(',')}\n`);
  }, 60000);
  it('advertises sinPhase and executes through MCP', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'phase-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(options()).valid).toBe(true);
      expect((await client.callTool({ name: 'spice_monte_carlo', arguments: options() })).isError).not.toBe(true);
    } finally { await client.close(); await server.close(); }
  }, 60000);
  it('rejects invalid targets and parameters before execution', async () => {
    const base = options();
    const invalidPhases = [undefined, 0, -1, NaN, Infinity, -Infinity, '30'].map(phase => {
      const req = request(); req.input.document.circuit.components[0].params.phase = phase; return { ...base, request: req };
    });
    const malformed = ['offset', 'amplitude', 'frequency', 'delay', 'damping'].map(key => {
      const req = request(); req.input.document.circuit.components[0].params[key] = 'bad'; return { ...base, request: req };
    });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'pulse';
    const duplicate = request(); duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[0], name: 'v1' });
    const omitted = request(); delete omitted.input.document.circuit.components[0].params.phase;
    const cases = [
      ...invalidPhases, ...malformed, ...[wrongWave, duplicate, omitted].map(request => ({ ...base, request })),
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 in 0 1\n.end' } } },
      ...['R1', 'Vmissing'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      { ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'V1' }] },
      ...[NaN, Infinity, -1, 0.5].map(sigma => ({ ...base, tolerances: [{ ...base.tolerances[0], sigma }] })),
      { ...base, tolerances: Array.from({ length: 129 }, () => base.tolerances[0]) },
      { ...base, measurements: Array.from({ length: 129 }, () => measurements[0]) },
      { ...base, seed: 35, tolerances: [{ ...base.tolerances[0], sigma: 0.49, distribution: 'gaussian' }] },
    ];
    for (const args of cases) {
      let calls = 0;
      await expect(runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async () => { calls++; return { content: [] }; }, () => {}), JSON.stringify(args)).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
      expect(calls).toBe(0);
    }
    const limit = await executeTool('spice_monte_carlo', { ...base, runs: 1001 });
    expect(limit).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT', phase: 'validation' } } });
  });
});
