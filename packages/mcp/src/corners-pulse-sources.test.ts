import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { DEFAULT_MCP_LIMITS, executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { runCorners } from './corners.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const pulse = { waveform: 'pulse', v1: 0, v2: 1, delay: 0.001, rise: 0.0001, fall: 0.0001, width: 0.002, period: 0.006 };
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'sense'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'sense', pulse),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
    ...(type === 'I' ? [component('V', 'VSense', 'sense', 'out', { dc: 0 })] : []),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.005 }],
} } });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}

describe('native pulse source corners', () => {
  it('runs a named voltage plateau corner', async () => {
    const result = await executeTool('spice_corners', { request: request(), measurement, corners: [{ name: 'high', pulseSources: { drive: { v1: 0, v2: 3 } } }] });
    expect(result.structuredContent, JSON.stringify(result)).toMatchObject({ corners: [{ status: 'complete', value: expect.closeTo(3, 6) }] });
  });

  it.each(['V', 'I'])('runs %s plateaus through the MCP server and matches explicit documents', async type => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'pulse-corners-test', version: '1' });
    await server.connect(st);
    await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      const levels = type === 'V' ? [{ v1: -1, v2: 3 }, { v1: 0, v2: 5 }] : [{ v1: -0.001, v2: 0.002 }, { v1: 0, v2: 0.004 }];
      const measurements = [0.0005, 0.002].flatMap((at, i) => [
        { id: `v${i}`, measurement: { ...measurement, at } },
        ...(type === 'I' ? [{ id: `i${i}`, measurement: { ...measurement, signal: 'i(VSense)', at } }] : []),
      ]);
      const req = request(type);
      const args = { request: req, measurements, corners: levels.map((v, i) => ({ name: `c${i}`, pulseSources: { dRiVe: v } })) };
      const before = structuredClone(args);
      freeze(args);
      expect(validate(args).valid).toBe(true);
      for (const value of [{ v1: 1 }, { v2: 1 }]) {
        expect(validate({ ...args, corners: [{ name: 'partial', pulseSources: { Drive: value } }] }).valid).toBe(true);
      }
      for (const value of [{}, { v1: 1, v2: '2' }, { v1: 1, v2: 2, extra: 0 }]) {
        expect(validate({ ...args, corners: [{ name: 'bad', pulseSources: { Drive: value } }] }).valid).toBe(false);
      }
      const result = await client.callTool({ name: 'spice_corners', arguments: args });
      const entries = (result.structuredContent as { corners: { status: string; measurements: { value: number }[] }[] }).corners;
      for (const [i, level] of levels.entries()) {
        expect(entries[i].status, JSON.stringify(result)).toBe('complete');
        const explicit = request(type);
        explicit.input.document.circuit.components[0].params = { ...pulse, ...level };
        const direct = await client.callTool({ name: 'spice_measure', arguments: { request: explicit, measurements: measurements.map(m => m.measurement) } });
        const reference = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
        for (const [j, expected] of [level.v1, level.v2].entries()) {
          const index = j * (type === 'I' ? 2 : 1);
          const value = entries[i].measurements[index].value;
          close(value, expected * (type === 'I' ? 1000 : 1));
          close(value, reference[index].value);
          process.stdout.write(`plateau ${type} corner=${i} level=${j} measured=${value} expected=${expected * (type === 'I' ? 1000 : 1)} direct=${reference[index].value}\n`);
          if (type === 'I') {
            const current = entries[i].measurements[index + 1].value;
            close(current, expected);
            close(current, reference[index + 1].value);
            process.stdout.write(`current corner=${i} level=${j} measured=${current} expected=${expected} direct=${reference[index + 1].value}\n`);
          }
        }
      }
      expect(args).toEqual(before);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('isolates malformed and invalid targets from a later valid corner and summary', async () => {
    const good = { v1: 0, v2: 2 };
    const bad: unknown[] = [{ missing: good }, { Drive: good, DRIVE: good }, { RLoad: good }, { 'bad name': good }, null, [],
      { Drive: null }, { Drive: [] }, { Drive: {} },
      { Drive: { ...good, extra: 1 } }, ...[NaN, Infinity, -Infinity, '1'].flatMap(v => [{ Drive: { v1: v, v2: 1 } }, { Drive: { v1: 0, v2: v } }])];
    const args = { request: request(), measurement, corners: [...bad.map((pulseSources, i) => ({ name: `bad${i}`, pulseSources })), { name: 'good', pulseSources: { drive: good } }] };
    const response = await executeTool('spice_corners', args);
    const data = response.structuredContent as { corners: unknown[]; summary: unknown };
    for (let i = 0; i < bad.length; i++) expect(data.corners[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
    expect(data.corners[bad.length]).toMatchObject({ status: 'complete', value: expect.closeTo(2, 6) });
    expect(data.summary).toMatchObject({ min: { name: 'good' }, max: { name: 'good' }, spread: 0 });
  });

  it('rejects ambiguous names, nonpulse waveforms and unsupported formats', async () => {
    const req = request();
    const duplicate = structuredClone(req);
    duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', pulse));
    const nonpulse = structuredClone(req);
    nonpulse.input.document.circuit.components[0].params = { waveform: 'dc', dc: 1 };
    for (const r of [duplicate, nonpulse]) {
      const result = await executeTool('spice_corners', { request: r, measurement, corners: [{ name: 'bad', pulseSources: { Drive: { v1: 0, v2: 2 } } }] });
      expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] } });
    }
    const text = { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 out 0 1\nR1 out 0 1k\n.tran 1u 1m\n.end' } };
    const circuit = { apiVersion: '1', input: { format: 'circuit-json', circuit: [] } };
    for (const [r, format] of [[text, 'spice'], [circuit, 'circuit-json']] as const) {
      const result = await runCorners({ request: r, measurement, corners: [{ name: 'bad', pulseSources: {} }] }, r as SimulationRequestV1, format, async () => { throw new Error('unexpected execution'); }, () => {});
      expect(result).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
  });

  it('composes multiple overrides without touching pulse timing or other params', async () => {
    const req = request();
    req.input.document.circuit.components.push(component('I', 'LoadDrive', '0', 'out', { ...pulse }));
    const args = { request: req, measurement, corners: [{ name: 'both', pulseSources: { drive: { v1: -2, v2: 3 }, loaddrive: { v1: 0, v2: 0.001 } }, components: { rload: 2000 } }] };
    const before = structuredClone(args);
    freeze(args);
    let observed: SimulationRequestV1 | undefined;
    const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      observed = changed;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(result.corners[0], JSON.stringify(result)).toMatchObject({ status: 'complete', value: expect.closeTo(3, 6) });
    expect(observed?.input.format === 'spice-ts' && observed.input.document.circuit.components.map(c => c.params)).toMatchObject([
      { ...pulse, v1: -2, v2: 3 }, { resistance: 2000 }, { ...pulse, v1: 0, v2: 0.001 },
    ]);
    expect(args).toEqual(before);
    const quota = await executeTool('spice_corners', args, { limits: { ...DEFAULT_MCP_LIMITS, maxSerializedResultBytes: 50 } });
    expect(quota).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
  });

  it('propagates the shared deadline during pulse override batches', async () => {
    const deadline = { code: 'RESOURCE_LIMIT', details: { limit: 'maxWallTimeMs' } };
    let checks = 0;
    let solved = false;
    await expect(runCorners({ measurement, corners: [{ name: 'limited', pulseSources: { drive: { v1: 0, v2: 1 } } }] }, request() as SimulationRequestV1, 'spice-ts', async () => { solved = true; return { content: [] }; }, () => { if (++checks === 2) throw deadline; })).rejects.toBe(deadline);
    expect(solved).toBe(false);
  });
});
