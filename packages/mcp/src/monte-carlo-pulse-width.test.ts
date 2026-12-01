import { describe, expect, it } from 'vitest';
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
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'pulse', v1: 0, v2: 2, delay: 0, rise: 0, fall: 0, width: 0.003, period: 0.006 }),
    component('R', 'R1', 'in', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00001, stopTime: 0.006 }],
} } });
const measurements = [{ kind: 'at', signal: 'v(in)', analysis: 0, at: 0.002 }];
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type}1`, quantity: 'pulseWidth', sigma: 0, distribution: 'uniform' }], measurements });
function draws(seed: number, distribution: string, count: number, sigma: number): number[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296 + 0.5 / 4294967296;
  };
  return Array.from({ length: count }, () => 0.003 * (1 + sigma * (distribution === 'uniform'
    ? Math.sqrt(3) * (2 * random() - 1)
    : Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()))));
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

describe('native PULSE width Monte Carlo', () => {
  it('accepts a nominal width through the real tool', async () => {
    const result = await executeTool('spice_monte_carlo', options());
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(monteCarloProperties.tolerances.items.properties.quantity.enum).toContain('pulseWidth');
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].map(distribution => [type, distribution])))('samples %s %s without mutation', async (type, distribution) => {
    const base = options(type);
    const args = { ...base, runs: 4, tolerances: [{ ...base.tolerances[0], element: `${type.toLowerCase()}1`, sigma: 0.1, distribution }] };
    const before = structuredClone(args); freeze(args);
    const widths: number[] = [];
    const execute = async (changed: Parameters<typeof runMonteCarlo>[1]) => {
      if (changed.input.format !== 'spice-ts') throw new Error('unexpected input');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      widths.push(params.width as number); params.width = 0.003;
      expect(copy).toEqual(before.request);
      return { content: [], structuredContent: { measurements: [{ value: widths[widths.length - 1], unit: 's' }] } };
    };
    const first = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], execute, () => {});
    expect(widths).toEqual(draws(args.seed, distribution, args.runs, 0.1));
    widths.length = 0;
    expect(await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], execute, () => {})).toEqual(first);
    expect(widths).toEqual(draws(args.seed, distribution, args.runs, 0.1));
    expect(args).toEqual(before);
    const nominal = { ...args, tolerances: [{ ...args.tolerances[0], sigma: 0 }] };
    widths.length = 0;
    await runMonteCarlo(nominal, nominal.request as Parameters<typeof runMonteCarlo>[1], execute, () => {});
    expect(widths).toEqual(Array(args.runs).fill(0.003));
  });
  it.each(['V', 'I'])('integrates sampled %s pulses over a full period', async type => {
    const base = options(type);
    const args = { ...base, tolerances: [{ ...base.tolerances[0], sigma: 0.1 }], measurements: [{ kind: 'integ', signal: 'v(in)', analysis: 0, from: 0, to: 0.006 }] };
    const actual = await executeTool('spice_monte_carlo', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    const widths = draws(args.seed, 'uniform', args.runs, 0.1);
    const areas: number[] = [];
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      const result = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      areas.push((result.structuredContent as { measurements: { value: number }[] }).measurements[0].value);
      return result;
    }, () => {});
    expect(replay).toEqual(actual.structuredContent);
    areas.forEach((value, i) => {
      const expected = widths[i] * (type === 'V' ? 2 : 2000);
      process.stdout.write(`area ${type} run=${i + 1} width=${widths[i]} expected=${expected} actual=${value}\n`);
      // Bound the integration error by two transient timesteps at the pulse amplitude.
      expect(Math.abs(value - expected)).toBeLessThanOrEqual((type === 'V' ? 2 : 2000) * 0.00001 * 2);
    });
  }, 30000);
  it('advertises schema and rejects invalid runtime targets and draws', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'width-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_monte_carlo')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(options()).valid).toBe(true);
      expect(validate({ ...options(), tolerances: [{ ...options().tolerances[0], sigma: -1 }] }).valid).toBe(false);
      const viaTransport = await client.callTool({ name: 'spice_monte_carlo', arguments: options() });
      expect(viaTransport.isError, JSON.stringify(viaTransport.structuredContent)).not.toBe(true);
    } finally { await client.close(); await server.close(); }
    const base = options();
    const badWidths = [0, -1, NaN, Infinity, '0.003', undefined].map(width => {
      const req = request(); req.input.document.circuit.components[0].params.width = width; return { ...base, request: req };
    });
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'sin';
    const wrongType = request(); wrongType.input.document.circuit.components[0].type = 'I';
    const ambiguous = request(); ambiguous.input.document.circuit.components.push({ ...ambiguous.input.document.circuit.components[0], name: 'v1' });
    const cases = [
      ...badWidths, ...[wrongWave, wrongType, ambiguous].map(req => ({ ...base, request: req })),
      { ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* x\nV1 in 0 1\n.end' } } },
      ...['Vmissing', 'R1'].map(element => ({ ...base, tolerances: [{ ...base.tolerances[0], element }] })),
      ...[-1, 0.5, NaN, Infinity, '0.1'].map(sigma => ({ ...base, tolerances: [{ ...base.tolerances[0], sigma }] })),
      { ...base, seed: 35, tolerances: [{ ...base.tolerances[0], sigma: 0.49, distribution: 'gaussian' }] },

    ];
    for (const args of cases) {
      const result = await executeTool('spice_monte_carlo', args);
      expect(result, JSON.stringify(args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
    for (const [width, seed] of [[Number.MAX_VALUE, 43], [Number.MIN_VALUE, 39]]) {
      const req = request(); req.input.document.circuit.components[0].params.width = width;
      const args = { ...base, seed, request: req, tolerances: [{ ...base.tolerances[0], sigma: 0.49, distribution: 'uniform' }] };
      let calls = 0;
      await expect(runMonteCarlo(args, req as Parameters<typeof runMonteCarlo>[1], async () => {
        calls++; return { content: [] };
      }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('crosses zero'), phase: 'validation' });
      expect(calls).toBe(0);
    }
  }, 30000);
});
