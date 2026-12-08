import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { runMonteCarlo } from './monte-carlo.js';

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
const measurements = [{ kind: 'at', signal: 'mag(v(out))', analysis: 0, at: 100 }];
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type}1`, quantity: 'acMagnitude', sigma: 0, distribution: 'uniform' }], measurements });
type Stats = { count: number; unit: string; mean: number; std: number; min: number; max: number; p5: number; p95: number };

// Independent replay of the documented Mulberry32, including two draws per Gaussian.
function expectedValues(seed: number, distribution: string, runs: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  const draw = () => distribution === 'uniform' ? Math.sqrt(3) * (2 * random() - 1) : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  return Array.from({ length: runs }, () => {
    const magnitude = 2 * (1 + 0.1 * draw());
    const resistance = 1000 * (1 + 0.05 * draw());
    return magnitude * 1000 / (resistance + 1000);
  });
}
function expectedStats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const percentile = (p: number) => { const x = p * (values.length - 1); const lo = Math.floor(x); return sorted[lo] + (sorted[Math.ceil(x)] - sorted[lo]) * (x - lo); };
  return { count: values.length, unit: 'V', mean, std: Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1)), min: sorted[0], max: sorted[sorted.length - 1], p5: percentile(0.05), p95: percentile(0.95) };
}
function compare(actual: Stats, expected: Stats) {
  expect(actual.unit).toBe(expected.unit);
  let maxError = 0;
  for (const key of ['count', 'mean', 'std', 'min', 'max', 'p5', 'p95'] as const) {
    const error = Math.abs(actual[key] - expected[key]);
    maxError = Math.max(error, maxError);
    expect(error, key).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected[key]) * 1e-6));
  }
  return maxError;
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
}

describe('AC source Monte Carlo', () => {
  it.each(['V', 'I'])('executes %s excitation with zero tolerance', async type => {
    const result = await executeTool('spice_monte_carlo', options(type));
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    const stats = (result.structuredContent as { statistics: { mean: number; std: number; min: number; max: number; p5: number; p95: number }[] }).statistics[0];
    const expected = type === 'V' ? 1 : 2000;
    for (const k of ['mean', 'min', 'max', 'p5', 'p95'] as const) expect(Math.abs(stats[k] - expected)).toBeLessThanOrEqual(Math.max(1e-12, expected * 1e-6));
    expect(stats.std).toBeLessThanOrEqual(1e-12);
  });

  it.each(['uniform', 'gaussian'])('replays %s mixed source and passive draws', async distribution => {
    const args = { ...options(), runs: 6, tolerances: [
      { element: 'v1', quantity: 'acMagnitude', sigma: 0.1, distribution },
      { element: 'R1', quantity: 'value', sigma: 0.05, distribution },
    ] };
    const before = structuredClone(args);
    freeze(args);
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const other = await executeTool('spice_monte_carlo', { ...args, seed: 124 });
    expect(other.isError).not.toBe(true);
    expect(other.structuredContent).not.toEqual(actual.structuredContent);
    const stats = (actual.structuredContent as { statistics: Stats[] }).statistics[0];
    const expected = expectedStats(expectedValues(args.seed, distribution, args.runs));
    const error = compare(stats, expected);
    expect(error).toBeLessThan(1e-6);
    expect(args).toEqual(before);
  });

  it('preserves the frozen original and changes only magnitude on each run', async () => {
    const args = { ...options(), tolerances: [{ ...options().tolerances[0], sigma: 0.1 }] };
    const before = structuredClone(args);
    freeze(args);
    const observed: number[] = [];
    const result = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected input');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      observed.push(params.magnitude as number);
      expect(params).toMatchObject({ waveform: 'ac', dc: 2, phase: 30 });
      params.magnitude = 2;
      expect(copy).toEqual(before.request);
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(result.statistics[0].count).toBe(3);
    expect(new Set(observed).size).toBe(3);
    expect(args).toEqual(before);
  });

  it('validates quantity, targets, magnitude and input format with structured errors', async () => {
    const base = options();
    const badRequests = [0, -1, NaN, Infinity, '2', undefined].map(magnitude => {
      const req = request(); req.input.document.circuit.components[0].params.magnitude = magnitude;
      return req;
    });
    const nonAc = request(); nonAc.input.document.circuit.components[0].params.waveform = 'dc';
    const cases = [
      ...badRequests.map(req => ({ ...base, request: req })),
      { ...base, request: nonAc },
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 in 0 1\nR1 in 0 1k\n.op\n.end' } } },
      ...['bogus', null, 3].map(quantity => ({ ...base, tolerances: [{ ...base.tolerances[0], quantity }] })),
      ...['Vmissing', 'R1'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      { ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'v1', quantity: 'value' }] },
      { ...base, tolerances: [{ ...base.tolerances[0], quantity: 'value' }] },
    ];
    for (const test of cases) {
      const result = await executeTool('spice_monte_carlo', test);
      expect(result, JSON.stringify(test)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });

  it('registers the optional enum and executes through a real MCP server', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'ac-monte-carlo-test', version: '1' });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      const base = options();
      expect(validate(base).valid).toBe(true);
      expect(validate({ ...base, tolerances: [{ ...base.tolerances[0], quantity: 'value' }] }).valid).toBe(true);
      for (const quantity of ['AC', null, 1]) expect(validate({ ...base, tolerances: [{ ...base.tolerances[0], quantity }] }).valid).toBe(false);
      for (const type of ['V', 'I']) {
        const result = await client.callTool({ name: 'spice_monte_carlo', arguments: options(type) });
        expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
        expect(result.structuredContent).toMatchObject({ statistics: [{ count: 3, mean: expect.closeTo(type === 'V' ? 1 : 2000, 6) }] });
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});
