import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import { executeTool } from './server.js';
import { runMonteCarlo, monteCarloProperties } from './monte-carlo.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'exp', v1: 0.1, v2: 2, td1: 0.001, tau1: 0.001, td2: 0.004, tau2: 0.001, dc: 0.1 }),
    component('R', 'R1', 'in', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.000001, stopTime: 0.005 }],
} } });
const measurements = [{ kind: 'at', signal: 'v(in)', analysis: 0, at: 0.002 }];
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type}1`, quantity: 'expHigh', sigma: 0, distribution: 'uniform' }], measurements });
type Stats = { count: number; unit: string; mean: number; std: number; min: number; max: number; p5: number; p95: number };
function draws(seed: number, distribution: string, count: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296 + 0.5 / 4294967296;
  };
  return Array.from({ length: count }, () => 2 * (1 + 0.1 * (distribution === 'uniform'
    ? Math.sqrt(3) * (2 * random() - 1)
    : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()))));
}
function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const percentile = (p: number) => { const x = p * (values.length - 1); const i = Math.floor(x); return sorted[i] + (sorted[Math.ceil(x)] - sorted[i]) * (x - i); };
  return { count: values.length, unit: 'V', mean, std: Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1)), min: sorted[0], max: sorted[sorted.length - 1], p5: percentile(0.05), p95: percentile(0.95) };
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

describe('native EXP high Monte Carlo', () => {
  it.each(['V', 'I'])('executes a zero-sigma %s rise', async type => {
    const args = options(type);
    const result = await executeTool('spice_monte_carlo', args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    const direct = await executeTool('spice_measure', { request: args.request, measurements });
    expect(direct.isError, JSON.stringify(direct.structuredContent)).not.toBe(true);
    const expected = (direct.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
    const native = await simulateProtocolV1(args.request as Parameters<typeof simulateProtocolV1>[0]);
    const analysis = native.analyses[0];
    if (analysis.type !== 'tran') throw new Error('transient required');
    const index = analysis.timeS.findIndex(t => t >= 0.002);
    expect(index).toBeGreaterThan(0);
    const fraction = (0.002 - analysis.timeS[index - 1]) / (analysis.timeS[index] - analysis.timeS[index - 1]);
    const values = analysis.voltagesV.in!;
    const nativeExpected = values[index - 1] + fraction * (values[index] - values[index - 1]);
    const analytic = (0.1 + 1.9 * (1 - Math.exp(-1))) * (type === 'V' ? 1 : 1000);
    const actual = (result.structuredContent as { statistics: Stats[] }).statistics[0].mean;
    const error = Math.abs(actual - analytic) / analytic;
    process.stdout.write(`EXP ${type}: analytic=${analytic}, core=${nativeExpected}, direct=${expected}, actual=${actual}, normalizedError=${error}\n`);
    expect(error).toBeLessThan(1e-6);
    expect(Math.abs(actual - expected) / analytic).toBeLessThan(1e-6);
    expect(Math.abs(actual - nativeExpected) / analytic).toBeLessThan(1e-6);
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].map(distribution => [type, distribution])))('replays %s %s without mutation or compounding', async (type, distribution) => {
    const args = { ...options(type), runs: 6, tolerances: [{ ...options(type).tolerances[0], sigma: 0.1, distribution }] };
    const before = structuredClone(args); freeze(args);
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const nominal = await executeTool('spice_monte_carlo', { ...options(type), runs: args.runs });
    expect(nominal.isError, JSON.stringify(nominal.structuredContent)).not.toBe(true);
    const nominalStats = (nominal.structuredContent as { statistics: Stats[] }).statistics[0];
    const variedStats = (actual.structuredContent as { statistics: Stats[] }).statistics[0];
    expect(variedStats.std).toBeGreaterThan(0);
    expect(variedStats.std).toBeGreaterThan(nominalStats.std + 1e-6);
    const measured: number[] = []; const levels: number[] = [];
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected format');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      levels.push(params.v2 as number); params.v2 = 2;
      expect(copy).toEqual(before.request);
      const reference = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(reference.isError, JSON.stringify(reference.structuredContent)).not.toBe(true);
      measured.push((reference.structuredContent as { measurements: { value: number }[] }).measurements[0].value);
      return reference;
    }, () => {});
    expect(replay).toEqual(actual.structuredContent);
    expect(levels).toEqual(draws(args.seed, distribution, args.runs));
    expect(new Set(levels).size).toBeGreaterThan(1);
    const analytic = levels.map(v2 => (0.1 + (v2 - 0.1) * (1 - Math.exp(-1))) * (type === 'V' ? 1 : 1000));
    for (let i = 0; i < measured.length; i++) {
      expect(Math.abs(measured[i] - analytic[i])).toBeLessThanOrEqual(1e-6 * Math.abs(analytic[i]));
    }
    const expected = stats(analytic); const summary = replay.statistics[0]; let maxError = 0;
    expect(summary).toMatchObject({ count: expected.count, unit: expected.unit });
    for (const key of ['mean', 'std', 'min', 'max', 'p5', 'p95'] as const) {
      const error = Math.abs(summary[key] - expected[key]); maxError = Math.max(error, maxError);
      expect(error).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected[key]));
    }
    process.stdout.write(`EXP ${type} ${distribution}: max statistics absolute error=${maxError}\n`);
    expect(args).toEqual(before);
  }, 30000);
  it('exposes the explicit quantity in discovery', () => {
    expect(monteCarloProperties.tolerances.items.properties.quantity.enum).toContain('expHigh');
  });
  it('advertises and executes the quantity through MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'exp-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(options()).valid).toBe(true);
      for (const type of ['V', 'I']) {
        const result = await client.callTool({ name: 'spice_monte_carlo', arguments: options(type) });
        expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      }
    } finally { await client.close(); await server.close(); }
  });
  it('rejects invalid targets, fields and nominal levels', async () => {
    const base = options();
    const badRequests = [0, -1, NaN, Infinity, -Infinity, '2', undefined].map(v2 => {
      const req = request(); req.input.document.circuit.components[0].params.v2 = v2; return req;
    });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'sin';
    const ambiguous = request(); ambiguous.input.document.circuit.components.push({ ...ambiguous.input.document.circuit.components[0], name: 'v1' });
    const cases = [
      ...badRequests.map(req => ({ ...base, request: req })),
      { ...base, request: wrongWave }, { ...base, request: ambiguous },
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* x\nV1 in 0 1\n.end' } } },
      { ...base, request: { apiVersion: '1', input: { format: 'circuit-json', circuit: [] } } },
      ...['Vmissing', 'R1'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      ...['unknown', null, 3, 'value', 'acMagnitude', 'sinAmplitude', 'pulseHigh'].map(quantity => ({ ...base, tolerances: [{ ...base.tolerances[0], quantity }] })),
      ...[-1, 0.5, NaN, Infinity, '0.1'].map(sigma => ({ ...base, tolerances: [{ ...base.tolerances[0], sigma }] })),
      { ...base, tolerances: [{ ...base.tolerances[0], distribution: 'invalid' }] },
      { ...base, tolerances: [{ ...base.tolerances[0], extra: 1 }] },
      { ...base, extra: true }, { ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'v1' }] },
    ];
    for (const args of cases) {
      const result = await executeTool('spice_monte_carlo', args);
      expect(result, JSON.stringify(args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });
  it('preserves resource caps and rejects zero-crossing perturbations', async () => {
    const base = options();
    const cap = await executeTool('spice_monte_carlo', { ...base, runs: 1001 });
    expect(cap).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT', phase: 'validation' } } });
    const tooMany = await executeTool('spice_monte_carlo', { ...base, measurements: Array.from({ length: 129 }, () => measurements[0]) });
    expect(tooMany).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    const crossing = await executeTool('spice_monte_carlo', { ...base, seed: 35, tolerances: [{ ...base.tolerances[0], sigma: 0.49, distribution: 'gaussian' }] });
    expect(crossing).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', message: expect.stringContaining('crosses zero'), phase: 'validation' } } });
  });
});
