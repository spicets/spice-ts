import { describe, expect, it } from 'vitest';
import { executeTool } from './server.js';
import { simulateProtocolV1 } from '@spice-ts/core';
import { runMonteCarlo } from './monte-carlo.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'sin', offset: 0.1, amplitude: 2, frequency: 100, delay: 0.0001, damping: 100, phase: 20 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }),
    type === 'V' ? component('C', 'C1', 'out', '0', { capacitance: 1e-6 }) : component('L', 'L1', 'out', '0', { inductance: 0.1 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00005, stopTime: 0.005 }],
} } });
const measurements = [{ kind: 'at', signal: 'v(out)', analysis: 0, at: 0.004 }];
const options = (type = 'V') => ({ request: request(type), runs: 4, seed: 123, tolerances: [{ element: `${type.toLowerCase()}1`, quantity: 'sinDamping', sigma: 0.1, distribution: 'uniform' }], measurements });
function draws(seed: number, distribution: string, count: number, sigma: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return (((n ^ (n >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  return Array.from({ length: count }, () => 100 * (1 + sigma * (distribution === 'uniform'
    ? Math.sqrt(3) * (2 * random() - 1)
    : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()))));
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

describe('native SIN damping Monte Carlo', () => {
  it('accepts damping through the real tool', async () => {
    const result = await executeTool('spice_monte_carlo', options());
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].flatMap(distribution => [0, 0.1].map(sigma => [type, distribution, sigma] as const))))('replays %s %s sigma=%s', async (type, distribution, sigma) => {
    const base = options(type);
    const args = { ...base, tolerances: [{ ...base.tolerances[0], sigma, distribution }] };
    const before = structuredClone(args); freeze(args);
    const sampled: number[] = []; const values: number[] = []; let maxError = 0;
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected input');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      const damping = params.damping as number; sampled.push(damping);
      params.damping = 100; expect(copy).toEqual(before.request);
      const explicit = request(type); explicit.input.document.circuit.components[0].params.damping = damping;
      const direct = await simulateProtocolV1(explicit as Parameters<typeof simulateProtocolV1>[0]);
      const analysis = direct.analyses[0]; if (analysis.type !== 'tran') throw new Error('transient required');
      const index = analysis.timeS.findIndex(t => t >= 0.004); expect(index).toBeGreaterThan(0);
      const fraction = (0.004 - analysis.timeS[index - 1]) / (analysis.timeS[index] - analysis.timeS[index - 1]);
      const voltages = analysis.voltagesV.out!;
      const reference = voltages[index - 1] + fraction * (voltages[index] - voltages[index - 1]); values.push(reference);
      const result = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      const value = (result.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
      const error = Math.abs(value - reference); maxError = Math.max(maxError, error);
      expect(error).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(reference));
      return result;
    }, () => {});
    expect(replay).toEqual(actual.structuredContent);
    expect(sampled).toEqual(draws(args.seed, distribution, args.runs, sigma));
    expect(new Set(sampled).size).toBe(sigma ? args.runs : 1);
    expect(new Set(values).size).toBe(sigma ? args.runs : 1);
    expect(args).toEqual(before);
    const sorted = [...values].sort((a, b) => a - b);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const std = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1));
    const percentile = (p: number) => { const i = (sorted.length - 1) * p; return sorted[Math.floor(i)] * (1 - i % 1) + sorted[Math.ceil(i)] * (i % 1); };
    const stats = replay.statistics[0];
    expect(stats.count).toBe(values.length); expect(stats.unit).toBe('V');
    for (const [key, value] of Object.entries({ mean, std, min: sorted[0], max: sorted.at(-1)!, p5: percentile(0.05), p95: percentile(0.95) })) {
      expect(Math.abs(stats[key as keyof typeof stats] as number - value)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(value));
    }
    process.stdout.write(`SIN damping ${type} ${distribution} sigma=${sigma}: seed=${args.seed} count=${sampled.length} damping=${sampled.join(',')} replay=${values.join(',')} maxError=${maxError} stats=${JSON.stringify(stats)}\n`);
  }, 60000);
  it('advertises schema and executes via MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'sin-damping-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(options()).valid).toBe(true);
      expect(validate({ ...options(), tolerances: [{ ...options().tolerances[0], quantity: 'unknown' }] }).valid).toBe(false);
      for (const type of ['V', 'I']) expect((await client.callTool({ name: 'spice_monte_carlo', arguments: options(type) })).isError).not.toBe(true);
    } finally { await client.close(); await server.close(); }
  }, 60000);
  it('rejects invalid input and negative draws before execution', async () => {
    const base = options();
    const badDampings = [undefined, 0, -1, NaN, Infinity, -Infinity, '100'].map(damping => {
      const req = request(); req.input.document.circuit.components[0].params.damping = damping; return { ...base, request: req };
    });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'pulse';
    const duplicate = request(); duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[0], name: 'v1' });
    const wrongType = request(); wrongType.input.document.circuit.components[0].type = 'R';
    const cases = [
      ...badDampings, ...[wrongWave, duplicate, wrongType].map(request => ({ ...base, request })),
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 in 0 1\n.end' } } },
      ...['R1', 'Vmissing'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      { ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'V1' }] },
      ...['unknown', null].map(quantity => ({ ...base, tolerances: [{ ...base.tolerances[0], quantity }] })),
      ...[NaN, Infinity, -1, 0.5].map(sigma => ({ ...base, tolerances: [{ ...base.tolerances[0], sigma }] })),
      ...[-1, 4294967296, 1.5].map(seed => ({ ...base, seed })),
      ...[0, -1, 1.5].map(runs => ({ ...base, runs })),
      { ...base, seed: 35, tolerances: [{ ...base.tolerances[0], sigma: 0.49, distribution: 'gaussian' }] },
    ];
    for (const args of cases) {
      let calls = 0;
      await expect(runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async () => { calls++; return { content: [] }; }, () => {}), JSON.stringify(args)).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
      expect(calls).toBe(0);
    }
    expect(draws(35, 'gaussian', 1, 0.49)[0]).toBeLessThan(0);
    const limit = await executeTool('spice_monte_carlo', { ...base, runs: 1001 });
    expect(limit).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT', phase: 'validation' } } });
  });
  it('keeps zero damping valid for ordinary simulations and rejects malformed source parameters', async () => {
    const zero = request(); zero.input.document.circuit.components[0].params.damping = 0;
    const direct = await simulateProtocolV1(zero as Parameters<typeof simulateProtocolV1>[0]);
    expect(direct.analyses[0].type).toBe('tran');
    const malformed = request(); malformed.input.document.circuit.components[0].params.frequency = 'bad';
    const result = await executeTool('spice_monte_carlo', { ...options(), request: malformed });
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
});
