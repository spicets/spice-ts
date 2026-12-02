import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { DEFAULT_MCP_LIMITS, executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { runCorners } from './corners.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const exp = { waveform: 'exp', v1: 0, v2: 1, td1: 0.001, tau1: 0.001, td2: 0.004, tau2: 0.001 };
const request = (type = 'V', rc = false, levels = { v1: 0, v2: 1 }) => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'I' ? '0' : 'drive', type === 'I' ? 'out' : '0', { ...exp, ...levels }),
    ...(type === 'V' ? [component('R', 'RLoad', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RGround', 'out', '0', { resistance: 1000 }),
    ...(rc ? [component('C', 'CLoad', 'out', '0', { capacitance: 1e-6 })] : []),
  ] }, analyses: [{ type: 'tran', timestep: 0.000001, stopTime: 0.005 }],
} } });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const close = (actual: number, expected: number) => {
  const error = Math.abs(actual - expected) / Math.max(1, Math.abs(expected));
  expect(error).toBeLessThanOrEqual(1e-6);
  return error;
};
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}

describe('native EXP source corners', () => {
  it.each([['V', false], ['V', true], ['I', false]] as const)('runs %s RC=%s corners over public MCP matching independent requests', async (type, rc) => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'exp-corners-test', version: '1' });
    await server.connect(st);
    await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      const levels = type === 'V' ? [{ v1: -1, v2: 3 }, { v1: 1, v2: 5 }] : [{ v1: -0.001, v2: 0.002 }, { v1: 0.001, v2: 0.004 }];
      const measurements = [0.002, 0.003].map((at, i) => ({ id: `v${i}`, measurement: { ...measurement, at } }));
      const args = { request: request(type, rc), measurements, corners: levels.map((v, i) => ({ name: `c${i}`, expSources: { dRiVe: v } })) };
      const before = structuredClone(args);
      freeze(args);
      expect(validate(args).valid).toBe(true);
      for (const value of [{ v1: 1 }, { v1: 1, v2: '2' }, { v1: 1, v2: 2, td1: -1 }]) {
        expect(validate({ ...args, corners: [{ name: 'bad', expSources: { Drive: value } }] }).valid).toBe(false);
      }
      const result = await client.callTool({ name: 'spice_corners', arguments: args });
      const data = result.structuredContent as { corners: { status: string; measurements: { value: number }[] }[]; summaries: { id: string; summary: { spread: number } }[] };
      for (const [i, level] of levels.entries()) {
        expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
        const direct = await client.callTool({ name: 'spice_measure', arguments: { request: request(type, rc, level), measurements: measurements.map(m => m.measurement) } });
        const reference = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
        for (const [j, ref] of reference.entries()) {
          const actual = data.corners[i].measurements[j].value;
          const error = close(actual, ref.value);
          process.stdout.write(`EXP ${type} rc=${rc} corner=${i} sample=${j} expected=${ref.value} actual=${actual} error=${error}\n`);
        }
        if (!rc) {
          const expected = (level.v1 + (level.v2 - level.v1) * (1 - Math.exp(-1))) * (type === 'V' ? 0.5 : 1000);
          const actual = data.corners[i].measurements[0].value;
          const error = close(actual, expected);
          process.stdout.write(`analytic ${type} corner=${i} expected=${expected} actual=${actual} error=${error}\n`);
        }
      }
      expect(data.summaries).toHaveLength(2);
      expect(data.summaries[0].summary.spread).toBeGreaterThan(0);
      expect(args).toEqual(before);
      const scalar = await client.callTool({ name: 'spice_corners', arguments: { request: before.request, measurement, corners: before.corners } });
      expect(scalar.structuredContent).toMatchObject({ corners: [{ status: 'complete' }, { status: 'complete' }], summary: { min: { name: 'c0' }, max: { name: 'c1' } } });
    } finally { await client.close(); await server.close(); }
  });

  it('isolates malformed overrides and invalid targets from a valid corner', async () => {
    const good = { v1: 0, v2: 2 };
    const bad: unknown[] = [{ missing: good }, { Drive: good, DRIVE: good }, { RGround: good }, { 'bad name': good }, null, [],
      { Drive: null }, { Drive: [] }, { Drive: {} }, { Drive: { v1: 0 } }, { Drive: { v2: 1 } },
      { Drive: { ...good, td1: -1 } }, ...[NaN, Infinity, -Infinity, '1'].flatMap(v => [{ Drive: { v1: v, v2: 1 } }, { Drive: { v1: 0, v2: v } }])];
    const result = await executeTool('spice_corners', { request: request(), measurement, corners: [...bad.map((expSources, i) => ({ name: `bad${i}`, expSources })), { name: 'good', expSources: { drive: good } }] });
    const data = result.structuredContent as { corners: unknown[]; summary: unknown };
    bad.forEach((_, i) => expect(data.corners[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
    expect(data.corners[bad.length]).toMatchObject({ status: 'complete' });
    expect(data.summary).toMatchObject({ min: { name: 'good' }, max: { name: 'good' }, spread: 0 });
  });

  it('rejects ambiguous and wrong-waveform targets and non-native inputs', async () => {
    const duplicate = request();
    duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', exp));
    const wrong = request();
    wrong.input.document.circuit.components[0].params.waveform = 'dc';
    for (const req of [duplicate, wrong]) {
      const result = await executeTool('spice_corners', { request: req, measurement, corners: [{ name: 'bad', expSources: { Drive: { v1: 0, v2: 2 } } }] });
      expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] } });
    }
    const text = { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 out 0 1\nR1 out 0 1k\n.tran 1u 1m\n.end' } };
    const circuit = { apiVersion: '1', input: { format: 'circuit-json', circuit: [] } };
    for (const [req, format] of [[text, 'spice'], [circuit, 'circuit-json']] as const) {
      const result = await runCorners({ measurement, corners: [{ name: 'bad', expSources: {} }] }, req as SimulationRequestV1, format, async () => { throw new Error('unexpected execution'); }, () => {});
      expect(result).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
  });

  it('preserves timing, unrelated data, and enforces quota and deadline', async () => {
    const req = { ...request(), options: { temperature: 40 } };
    Object.assign(req.input.document.circuit.components[0].params, { dc: 0.25 });
    const args = { request: req, measurement, corners: [{ name: 'both', expSources: { drive: { v1: -2, v2: 3 } }, components: { rground: 2000 } }] };
    const before = structuredClone(args);
    freeze(args);
    let observed: SimulationRequestV1 | undefined;
    const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      observed = changed;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'complete' });
    const expected = structuredClone(before.request);
    Object.assign(expected.input.document.circuit.components[0].params, { v1: -2, v2: 3 });
    expected.input.document.circuit.components[2].params.resistance = 2000;
    expect(observed).toEqual(expected);
    expect(args).toEqual(before);
    expect(await executeTool('spice_corners', args, { limits: { ...DEFAULT_MCP_LIMITS, maxSerializedResultBytes: 50 } })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
    const deadline = { code: 'RESOURCE_LIMIT', details: { limit: 'maxWallTimeMs' } };
    let checks = 0;
    await expect(runCorners(args, req as SimulationRequestV1, 'spice-ts', async () => { throw new Error('unexpected execution'); }, () => { if (++checks === 2) throw deadline; })).rejects.toBe(deadline);
  });
});
