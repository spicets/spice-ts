import { describe, expect, it } from 'vitest';
import { executeTool } from './server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { createMcpServer } from './index.js';
import { runCorners } from './corners.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const points = [{ time: 0, value: 0 }, { time: 0.001, value: 1 }];
const request = () => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component('V', 'Drive', 'out', '0', { waveform: 'pwl', points }), component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.002 }],
} } });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.001 };

describe('PWL source corners', () => {
  it('rejects a path into a replaced point array while allowing a separate target', async () => {
    const result = await executeTool('spice_corners', { request: request(), measurement, corners: [
      { name: 'overlap', paths: { 'drive/params/points/1/value': 2 }, pwlSources: { DRIVE: { points } } },
      { name: 'distinct', paths: { 'r1/params/resistance': 2000 }, pwlSources: { drive: { points } } },
    ] });
    expect(result.structuredContent).toMatchObject({ corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST', phase: 'validation' } },
      { status: 'complete', value: expect.closeTo(1, 6) },
    ] });
  });
  it('replaces native source points case-insensitively', async () => {
    const result = await executeTool('spice_corners', { request: request(), measurement, corners: [{ name: 'high', pwlSources: { drive: { points: [{ time: 0, value: 0 }, { time: 0.001, value: 3 }] } } }] });
    expect(result.structuredContent, JSON.stringify(result)).toMatchObject({ corners: [{ status: 'complete', value: expect.closeTo(3, 6) }] });
  });

  it.each(['V', 'I'])('matches core and an independent linear oracle for %s through MCP', async kind => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'pwl-corners', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const req = request();
      req.input.document.circuit.components[0] = component(kind, 'Drive', kind === 'V' ? 'out' : '0', kind === 'V' ? '0' : 'out', { waveform: 'pwl', points, delay: 0.0002, dc: 0 });
      const scale = kind === 'I' ? 0.001 : 1;
      const lists = [1, 2, -1].map(n => [{ time: 0, value: n * scale }, { time: 0.0008, value: 3 * n * scale }, { time: 0.0016, value: -n * scale }]);
      const times = [0, 0.00015, 0.0002, 0.0003, 0.00045, 0.0006, 0.00075, 0.0009, 0.001, 0.0012, 0.0014, 0.0016, 0.0018, 0.00195];
      const measurements = times.map((at, i) => ({ id: `m${i}`, measurement: { ...measurement, at } }));
      const args = { request: req, measurements, corners: lists.map((list, i) => ({ name: `c${i}`, pwlSources: { dRiVe: { points: list } } })) };
      const before = structuredClone(args);
      const freeze = (x: unknown): void => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.values(x).forEach(freeze); Object.freeze(x); } };
      freeze(args);
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      expect(validate(args).valid).toBe(true);
      expect(validate({ ...args, corners: [{ name: 'x', pwlSources: { Drive: { points: [] } } }] }).valid).toBe(false);
      const response = await client.callTool({ name: 'spice_corners', arguments: args });
      const result = response.structuredContent as { corners: { status: string; measurements: { value: number; unit: string }[] }[] };
      let maxOracle = 0, maxCore = 0;
      for (const [i, list] of lists.entries()) {
        expect(result.corners[i].status, JSON.stringify(response)).toBe('complete');
        const explicit = request();
        explicit.input.document.circuit.components[0] = component(kind, 'Drive', kind === 'V' ? 'out' : '0', kind === 'V' ? '0' : 'out', { waveform: 'pwl', points: list, delay: 0.0002, dc: 0 });
        const direct = await executeTool('spice_measure', { request: explicit, measurements: measurements.map(m => m.measurement) });
        const ref = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
        times.forEach((time, j) => {
          const t = Math.max(0, time - 0.0002);
          const first = list[0], middle = list[1], last = list[2];
          const expected = (t <= middle.time ? first.value + (middle.value - first.value) * t / middle.time : t <= last.time ? middle.value + (last.value - middle.value) * (t - middle.time) / (last.time - middle.time) : last.value) * (kind === 'I' ? 1000 : 1);
          const actual = result.corners[i].measurements[j].value;
          expect(result.corners[i].measurements[j].unit).toBe('V');
          maxOracle = Math.max(maxOracle, Math.abs(actual - expected));
          maxCore = Math.max(maxCore, Math.abs(actual - ref[j].value));
          expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected));
          expect(Math.abs(actual - ref[j].value)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(ref[j].value));
        });
      }
      process.stdout.write(`PWL ${kind} samples=${times.length * lists.length} oracleMax=${maxOracle} coreMax=${maxCore}\n`);
      expect((await client.callTool({ name: 'spice_corners', arguments: args })).structuredContent).toEqual(response.structuredContent);
      expect(args).toEqual(before);
    } finally { await client.close(); await server.close(); }
  });

  it('isolates invalid overrides and does not execute them', async () => {
    const good = { points: [{ time: 0, value: -1 }, { time: 0.001, value: 2 }] };
    const bad: unknown[] = [null, [], { missing: good }, { Drive: good, DRIVE: good }, { R1: good }, { Drive: {} }, { Drive: { points: [] } }, { Drive: { points: '0:0' } }, { Drive: { points: [{ time: -1, value: 0 }] } }, { Drive: { points: [{ time: 0, value: NaN }] } }, { Drive: { points: [{ time: 1, value: 0 }, { time: 0, value: 0 }] } }, { Drive: { points: [{ time: 0, value: 0, extra: 1 }] } }];
    const req = request(); let calls = 0;
    const args = { measurement, corners: [...bad.map((pwlSources, i) => ({ name: `bad${i}`, pwlSources })), { name: 'good', pwlSources: { drive: good } }] };
    const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => { calls++; return executeTool('spice_measure', { request: changed, measurements: list }); }, () => {});
    for (let i = 0; i < bad.length; i++) expect(result.corners[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
    expect(result.corners.at(-1)).toMatchObject({ status: 'complete', value: expect.closeTo(2, 6), unit: 'V' });
    expect(calls).toBe(1);
  });

  it('preserves repeat and permits equal-time points', async () => {
    const req = request();
    req.input.document.circuit.components[0].params = { waveform: 'pwl', points, delay: 0.0002, repeat: 0, dc: 2 };
    const replacement = [{ time: 0, value: 0 }, { time: 0.0005, value: 1 }, { time: 0.0005, value: 2 }, { time: 0.001, value: 0 }];
    let seen: SimulationRequestV1 | undefined;
    const result = await runCorners({ measurement: { ...measurement, at: 0.0015 }, corners: [{ name: 'repeat', pwlSources: { Drive: { points: replacement } } }] }, req as SimulationRequestV1, 'spice-ts', async (changed, list) => { seen = changed; return executeTool('spice_measure', { request: changed, measurements: list }); }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'complete', value: expect.closeTo(0.6, 6) });
    expect(seen?.input.format === 'spice-ts' && seen.input.document.circuit.components[0].params).toEqual({ waveform: 'pwl', points: replacement, delay: 0.0002, repeat: 0, dc: 2 });
    expect(seen?.input.format === 'spice-ts' && seen.input.document.circuit.components[1]).toEqual(req.input.document.circuit.components[1]);
    expect(seen?.input.format === 'spice-ts' && seen.input.document.analyses).toEqual(req.input.document.analyses);
  });

  it('rejects ambiguous targets, wrong waveforms and text input', async () => {
    const override = { Drive: { points } };
    const duplicate = request();
    duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', { waveform: 'pwl', points }));
    const wrong = request(); wrong.input.document.circuit.components[0].params = { waveform: 'dc', dc: 1 };
    for (const req of [duplicate, wrong]) {
      const result = await executeTool('spice_corners', { request: req, measurement, corners: [{ name: 'bad', pwlSources: override }] });
      expect(result.structuredContent).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
    const text = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\nR1 out 0 1k\n.tran 1u 1m\n.end' } } as SimulationRequestV1;
    let executed = false;
    const result = await runCorners({ measurement, corners: [{ name: 'bad', pwlSources: override }] }, text, 'spice', async () => { executed = true; return { content: [] }; }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
    expect(executed).toBe(false);
  });
});
