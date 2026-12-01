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
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'pulse', v1: 0, v2: 2, delay: 0.0001, rise: 0.0001, fall: 0.0001, width: 0.001, period: 0.003 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }),
    type === 'V' ? component('C', 'C1', 'out', '0', { capacitance: 1e-6 }) : component('L', 'L1', 'out', '0', { inductance: 0.1 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00005, stopTime: 0.008 }],
} } });
const measurements = [{ kind: 'at', signal: 'v(out)', analysis: 0, at: 0.0065 }];
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type.toLowerCase()}1`, quantity: 'pulsePeriod', sigma: 0, distribution: 'uniform' }], measurements: type === 'V' ? measurements : [{ ...measurements[0], signal: 'v(in)' }] });
function draws(seed: number, distribution: string, count: number, sigma: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return (((n ^ (n >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  return Array.from({ length: count }, () => 0.003 * (1 + sigma * (distribution === 'uniform'
    ? Math.sqrt(3) * (2 * random() - 1)
    : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()))));
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

describe('native PULSE period Monte Carlo', () => {
  it('accepts a nominal period through the real tool', async () => {
    const result = await executeTool('spice_monte_carlo', options());
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].map(distribution => [type, distribution])))('replays %s %s periods against independent native transients', async (type, distribution) => {
    const base = options(type);
    const args = { ...base, runs: 4, tolerances: [{ ...base.tolerances[0], sigma: 0.1, distribution }] };
    const before = structuredClone(args); freeze(args);
    const sampled: number[] = []; const values: number[] = []; let maxError = 0;
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    expect(await executeTool('spice_monte_carlo', args)).toEqual(actual);
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected input');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      const period = params.period as number; sampled.push(period);
      params.period = 0.003; expect(copy).toEqual(before.request);
      const explicit = request(type); explicit.input.document.circuit.components[0].params.period = period;
      const direct = await simulateProtocolV1(explicit as Parameters<typeof simulateProtocolV1>[0]);
      const analysis = direct.analyses[0]; if (analysis.type !== 'tran') throw new Error('transient required');
      const index = analysis.timeS.findIndex(t => t >= 0.0065); expect(index).toBeGreaterThan(0);
      const fraction = (0.0065 - analysis.timeS[index - 1]) / (analysis.timeS[index] - analysis.timeS[index - 1]);
      const voltages = analysis.voltagesV[type === 'V' ? 'out' : 'in']!;
      const reference = voltages[index - 1] + fraction * (voltages[index] - voltages[index - 1]);
      const result = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      const value = (result.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
      values.push(value);
      const error = Math.abs(value - reference); maxError = Math.max(maxError, error);
      expect(error).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(reference));
      return result;
    }, () => {});
    expect(replay).toEqual(actual.structuredContent);
    expect(sampled).toEqual(draws(args.seed, distribution, args.runs, 0.1));
    expect(new Set(sampled).size).toBe(args.runs);
    expect(new Set(values).size).toBeGreaterThan(1);
    expect(args).toEqual(before);
    const nominal = options(type); const once = await executeTool('spice_monte_carlo', nominal);
    expect(once.isError).not.toBe(true); expect(await executeTool('spice_monte_carlo', nominal)).toEqual(once);
    const zero: number[] = [];
    await runMonteCarlo(nominal, nominal.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected input');
      zero.push(changed.input.document.circuit.components[0].params!.period as number);
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(zero).toEqual([0.003, 0.003, 0.003]);
    process.stdout.write(`PULSE period ${type} ${distribution}: compared=${sampled.length} periods=${sampled.join(',')} values=${values.join(',')} max discrepancy=${maxError}\n`);
  }, 60000);
  it('advertises schema and executes via MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'pulse-period-test', version: '1' });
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
  it('rejects invalid input and negative draws before execution', async () => {
    const base = options();
    const badPeriods = [undefined, 0, -1, NaN, Infinity, -Infinity, '100'].map(period => {
      const req = request(); req.input.document.circuit.components[0].params.period = period; return { ...base, request: req };
    });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'sin';
    const duplicate = request(); duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[0], name: 'v1' });
    const cases = [
      ...badPeriods, { ...base, request: wrongWave }, { ...base, request: duplicate },
      { ...base, tolerances: [base.tolerances[0], base.tolerances[0]] },
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 in 0 1\n.end' } } },
      ...['R1', 'Vmissing'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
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
  it('rejects a nonfinite pulse shape instead of silently normalizing it', async () => {
    const args = options();
    args.request.input.document.circuit.components[0].params.rise = Infinity;
    const result = await executeTool('spice_monte_carlo', args);
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
});
