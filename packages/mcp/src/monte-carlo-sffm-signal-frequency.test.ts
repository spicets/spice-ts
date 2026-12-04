import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import { executeTool } from './server.js';
import { monteCarloProperties, runMonteCarlo } from './monte-carlo.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'sffm', offset: 0.1, amplitude: 2, carrierFrequency: 130, modulationIndex: 1.2, signalFrequency: 30, delay: 0.0005, signalPhase: 25, carrierPhase: 40, dc: 0.1 }),
    component('R', 'R1', 'in', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.0000001, stopTime: 0.0021 }],
} } });
const times = Array.from({ length: 8 }, (_, i) => 0.0012 + i * 0.0001);
const measurements = times.map(at => ({ kind: 'at', signal: 'v(in)', analysis: 0, at }));
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type}1`, quantity: 'sffmSignalFrequency', sigma: 0, distribution: 'uniform' }], measurements });
type Stats = { count: number; unit: string; mean: number; std: number; min: number; max: number; p5: number; p95: number };
const analytic = (frequency: number, type: string, time = times[0]) => { const t = time - 0.0005; return (0.1 + 2 * Math.sin(2 * Math.PI * 130 * t + 40 * Math.PI / 180 + 1.2 * Math.sin(2 * Math.PI * frequency * t + 25 * Math.PI / 180))) * (type === 'V' ? 1 : 1000); };
function draws(seed: number, distribution: string, count: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296 + 0.5 / 4294967296;
  };
  return Array.from({ length: count }, () => 30 * (1 + 0.1 * (distribution === 'uniform'
    ? Math.sqrt(3) * (2 * random() - 1)
    : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()))));
}
function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b); const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const percentile = (p: number) => { const x = p * (values.length - 1); const i = Math.floor(x); return sorted[i] + (sorted[Math.ceil(x)] - sorted[i]) * (x - i); };
  return { count: values.length, unit: 'V', mean, std: Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1)), min: sorted[0], max: sorted[sorted.length - 1], p5: percentile(0.05), p95: percentile(0.95) };
}
function freeze(value: unknown): void { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); } }

describe('native SFFM signal frequency Monte Carlo', () => {
  it.each(['V', 'I'])('matches analytic and native transient for zero-sigma %s', async type => {
    const args = options(type); const result = await executeTool('spice_monte_carlo', args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    const direct = await simulateProtocolV1(args.request as Parameters<typeof simulateProtocolV1>[0]);
    const analysis = direct.analyses[0]; if (analysis.type !== 'tran') throw new Error('transient required');
    let maxError = 0; let maxNativeError = 0;
    for (const [i, time] of times.entries()) {
      const index = analysis.timeS.findIndex(t => t >= time); expect(index).toBeGreaterThan(0);
      const f = (time - analysis.timeS[index - 1]) / (analysis.timeS[index] - analysis.timeS[index - 1]);
      const values = analysis.voltagesV.in!; const native = values[index - 1] + f * (values[index] - values[index - 1]);
      const expected = analytic(30, type, time); const actual = (result.structuredContent as { statistics: Stats[] }).statistics[i].mean;
      maxError = Math.max(maxError, Math.abs(actual - expected)); maxNativeError = Math.max(maxNativeError, Math.abs(actual - native));
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected));
      expect(Math.abs(actual - native)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(native));
    }
    process.stdout.write(`SFFM ${type}: samples=${times.length} max analytic error=${maxError} max native error=${maxNativeError}\n`);
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].map(distribution => [type, distribution])))('replays %s %s without mutation or compounding', async (type, distribution) => {
    const base = options(type); const args = { ...base, runs: 6, tolerances: [{ ...base.tolerances[0], sigma: 0.1, distribution }] };
    const before = structuredClone(args); freeze(args);
    const actual = await executeTool('spice_monte_carlo', args); expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const nominal = await executeTool('spice_monte_carlo', { ...base, runs: args.runs });
    expect(nominal.isError).not.toBe(true);
    expect((actual.structuredContent as { statistics: Stats[] }).statistics[0].std).toBeGreaterThan(1e-6);
    expect(actual.structuredContent).not.toEqual(nominal.structuredContent);
    const frequencies: number[] = [];
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected format');
      const copy = structuredClone(changed) as typeof args.request; const params = copy.input.document.circuit.components[0].params;
      frequencies.push(params.signalFrequency as number); params.signalFrequency = 30; expect(copy).toEqual(before.request);
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(replay).toEqual(actual.structuredContent); expect(frequencies).toEqual(draws(args.seed, distribution, args.runs));
    expect(new Set(frequencies).size).toBe(args.runs);
    const expected = stats(frequencies.map(a => analytic(a, type))); const summary = replay.statistics[0]; let maxError = 0;
    expect(summary).toMatchObject({ count: expected.count, unit: expected.unit });
    for (const key of ['mean', 'std', 'min', 'max', 'p5', 'p95'] as const) {
      const error = Math.abs(summary[key] - expected[key]); maxError = Math.max(error, maxError);
      expect(error).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected[key]));
    }
    process.stdout.write(`SFFM ${type} ${distribution}: draws=${JSON.stringify(frequencies)} max statistics absolute error=${maxError}\n`);
    expect(args).toEqual(before);
  }, 60000);
  it('advertises the explicit quantity', () => { expect(monteCarloProperties.tolerances.items.properties.quantity.enum).toContain('sffmSignalFrequency'); });
  it('advertises and executes through MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'sffm-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(options()).valid).toBe(true);
      for (const type of ['V', 'I']) {
        const result = await client.callTool({ name: 'spice_monte_carlo', arguments: options(type) });
        expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      }
    } finally { await client.close(); await server.close(); }
  });
  it('rejects invalid targets, fields and frequencies', async () => {
    const base = options();
    const badRequests = [0, -1, NaN, Infinity, -Infinity, '2', undefined].map(frequency => { const req = request(); req.input.document.circuit.components[0].params.signalFrequency = frequency; return req; });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'sin';
    const wrongType = request(); wrongType.input.document.circuit.components[0].type = 'I';
    const ambiguous = request(); ambiguous.input.document.circuit.components.push({ ...ambiguous.input.document.circuit.components[0], name: 'v1' });
    const cases = [
      ...badRequests.map(req => ({ ...base, request: req })), { ...base, request: wrongWave }, { ...base, request: wrongType }, { ...base, request: ambiguous },
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* x\nV1 in 0 1\n.end' } } },
      ...['Vmissing', 'R1'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      ...['unknown', null, 3, 'value', 'acMagnitude', 'sinAmplitude', 'pulseHigh', 'expHigh'].map(quantity => ({ ...base, tolerances: [{ ...base.tolerances[0], quantity }] })),
      ...[-1, 0.5, NaN, Infinity, '0.1'].map(sigma => ({ ...base, tolerances: [{ ...base.tolerances[0], sigma }] })),
      { ...base, tolerances: [{ ...base.tolerances[0], distribution: 'invalid' }] }, { ...base, tolerances: [{ ...base.tolerances[0], extra: 1 }] },
      { ...base, extra: true }, { ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'v1' }] },
    ];
    for (const args of cases) {
      expect(await executeTool('spice_monte_carlo', args), JSON.stringify(args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
      let simulated = false;
      await expect(runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async () => { simulated = true; throw new Error('unexpected simulation'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
      expect(simulated).toBe(false);
    }
  });
});