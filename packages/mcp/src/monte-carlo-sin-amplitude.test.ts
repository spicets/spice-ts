import { describe, expect, it } from 'vitest';
import { executeTool } from './server.js';
import { runMonteCarlo } from './monte-carlo.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'sin', offset: 0.1, amplitude: 2, frequency: 100, delay: 0.0001, damping: 1, phase: 20 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }),
    component('R', 'R2', 'out', '0', { resistance: 1000 }),
    component('C', 'C1', 'out', '0', { capacitance: 1e-6 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00005, stopTime: 0.005 }],
} } });
const measurements = [{ kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 }];
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type}1`, quantity: 'sinAmplitude', sigma: 0, distribution: 'uniform' }], measurements });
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
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}
function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const percentile = (p: number) => { const x = p * (values.length - 1); const i = Math.floor(x); return sorted[i] + (sorted[Math.ceil(x)] - sorted[i]) * (x - i); };
  return { count: values.length, unit: 'V', mean, std: Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1)), min: sorted[0], max: sorted[sorted.length - 1], p5: percentile(0.05), p95: percentile(0.95) };
}

describe('native SIN amplitude Monte Carlo', () => {
  it.each(['V', 'I'])('executes a zero-sigma %s source', async type => {
    const args = options(type);
    const result = await executeTool('spice_monte_carlo', args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    const direct = await executeTool('spice_measure', { request: args.request, measurements });
    expect(direct.isError, JSON.stringify(direct.structuredContent)).not.toBe(true);
    const expected = (direct.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
    expect(result.structuredContent).toMatchObject({ statistics: [{ count: 3, mean: expect.closeTo(expected, 9) }] });
  });

  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].map(distribution => [type, distribution])))('replays %s %s amplitudes and explicit transients', async (type, distribution) => {
    const args = { ...options(type), runs: 6, tolerances: [{ ...options(type).tolerances[0], sigma: 0.1, distribution }] };
    const before = structuredClone(args);
    freeze(args);
    const amplitudes = draws(args.seed, distribution, args.runs);
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const observed: number[] = [];
    const measured: number[] = [];
    let maxMeasurementError = 0;
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected format');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      const index = observed.length;
      observed.push(params.amplitude as number);
      expect(params.amplitude).toBe(amplitudes[index]);
      params.amplitude = 2;
      expect(copy).toEqual(before.request);
      const explicit = request(type);
      explicit.input.document.circuit.components[0].params.amplitude = amplitudes[index];
      const reference = await executeTool('spice_measure', { request: explicit, measurements: list });
      const result = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      expect(reference.isError, JSON.stringify(reference.structuredContent)).not.toBe(true);
      const ref = (reference.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
      const value = (result.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
      maxMeasurementError = Math.max(maxMeasurementError, Math.abs(value - ref));
      expect(Math.abs(value - ref)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(ref));
      measured.push(ref);
      return result;
    }, () => {});
    expect(replay).toEqual(actual.structuredContent);
    expect(observed).toEqual(amplitudes);
    const expected = stats(measured);
    const actualStats = replay.statistics[0];
    let maxError = 0;
    for (const key of ['mean', 'std', 'min', 'max', 'p5', 'p95'] as const) {
      const error = Math.abs(actualStats[key] - expected[key]);
      maxError = Math.max(maxError, error);
      expect(error).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected[key]));
    }
    process.stdout.write(`SIN ${type} ${distribution}: max summary absolute error ${maxError}; max explicit measurement absolute error ${maxMeasurementError}\n`);
    expect(args).toEqual(before);
  }, 30000);

  it('exposes discovery and executes through the MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'sin-monte-carlo-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(options()).valid).toBe(true);
      expect(validate({ ...options(), tolerances: [{ ...options().tolerances[0], quantity: 'unknown' }] }).valid).toBe(false);
      for (const type of ['V', 'I']) {
        const result = await client.callTool({ name: 'spice_monte_carlo', arguments: options(type) });
        expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      }
    } finally { await client.close(); await server.close(); }
  });

  it('rejects unsupported quantities, inputs, targets and nominal amplitudes', async () => {
    const base = options();
    const badRequests = [0, -1, NaN, Infinity, '2', undefined].map(amplitude => {
      const req = request(); req.input.document.circuit.components[0].params.amplitude = amplitude; return req;
    });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'pulse';
    const ambiguous = request(); ambiguous.input.document.circuit.components.push({ ...ambiguous.input.document.circuit.components[0], name: 'v1' });
    const cases = [
      ...badRequests.map(req => ({ ...base, request: req })),
      { ...base, request: wrongWave }, { ...base, request: ambiguous },
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* x\nV1 in 0 1\n.end' } } },
      ...['missing', 'R1'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      ...['unknown', null, 3, 'value', 'acMagnitude'].map(quantity => ({ ...base, tolerances: [{ ...base.tolerances[0], quantity }] })),
      { ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'v1' }] },
    ];
    for (const args of cases) {
      const result = await executeTool('spice_monte_carlo', args);
      expect(result, JSON.stringify(args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });

  it('preserves resource caps and rejects unrepresentable perturbations', async () => {
    const base = options();
    for (const args of [
      { ...base, runs: 1001 },
      { ...base, measurements: Array.from({ length: 129 }, () => measurements[0]) },
      { ...base, request: (() => { const r = request(); r.input.document.circuit.components[0].params.amplitude = Number.MAX_VALUE; return r; })(), tolerances: [{ ...base.tolerances[0], sigma: 0.49 }] },
    ]) {
      const result = await executeTool('spice_monte_carlo', args);
      expect(result.isError, JSON.stringify(result.structuredContent)).toBe(true);
      expect(['INVALID_REQUEST', 'RESOURCE_LIMIT']).toContain((result.structuredContent as { error: { code: string } }).error.code);
    }
    const crossing = await executeTool('spice_monte_carlo', { ...base, seed: 35, tolerances: [{ ...base.tolerances[0], sigma: 0.49, distribution: 'gaussian' }] });
    expect(crossing).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', message: expect.stringContaining('crosses zero'), phase: 'validation' } } });
  });
});
