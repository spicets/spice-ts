import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { DEFAULT_MCP_LIMITS, executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { runCorners } from './corners.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 130, modulationIndex: 1.2, signalFrequency: 30, delay: 0.0005, signalPhase: 25, carrierPhase: 40, dc: 0.25 };
const request = (type = 'V', levels = { offset: 0, amplitude: 1 }) => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'I' ? '0' : 'drive', type === 'I' ? 'out' : '0', { ...waveform, ...levels }),
    ...(type === 'V' ? [component('R', 'RLoad', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RGround', 'out', '0', { resistance: 1000 }),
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

describe('native SFFM source corners', () => {
  it.each(['V', 'I'])('runs %s corners over public MCP and matches native and analytic values', async type => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'sffm-corners-test', version: '1' });
    await server.connect(st);
    await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      const levels = type === 'V' ? [{ offset: -1, amplitude: 1 }, { offset: 1, amplitude: 3 }] : [{ offset: -0.001, amplitude: 0.001 }, { offset: 0.001, amplitude: 0.003 }];
      const measurements = [0.002, 0.003].map((at, i) => ({ id: `v${i}`, measurement: { ...measurement, at }, limits: { min: -10, max: 10 } }));
      const args = { request: request(type), measurements, corners: levels.map((v, i) => ({ name: `c${i}`, sffmSources: { dRiVe: v } })) };
      const before = structuredClone(args);
      freeze(args);
      expect(validate(args).valid).toBe(true);
      for (const value of [{ offset: 1 }, { offset: 1, amplitude: '2' }, { offset: 1, amplitude: 2, unknown: 0 }, { offset: 0, amplitude: -1 }]) {
        expect(validate({ ...args, corners: [{ name: 'bad', sffmSources: { Drive: value } }] }).valid).toBe(false);
      }
      const result = await client.callTool({ name: 'spice_corners', arguments: args });
      const data = result.structuredContent as { corners: { status: string; measurements: { value: number; withinLimits: boolean }[] }[]; summaries: { id: string; summary: { spread: number } }[] };
      for (const [i, level] of levels.entries()) {
        expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
        const direct = await simulateProtocolV1(request(type, level) as SimulationRequestV1);
        const trace = direct.analyses[0];
        if (trace.type !== 'tran') throw new Error('Expected transient result');
        for (const [j, sample] of measurements.entries()) {
          const at = sample.measurement.at;
          const upper = trace.timeS.findIndex(t => t >= at);
          expect(upper).toBeGreaterThan(0);
          const lo = upper - 1;
          const fraction = (at - trace.timeS[lo]) / (trace.timeS[upper] - trace.timeS[lo]);
          const reference = trace.voltagesV.out[lo] + fraction * (trace.voltagesV.out[upper] - trace.voltagesV.out[lo]);
          const actual = data.corners[i].measurements[j].value;
          const error = close(actual, reference);
          const t = measurements[j].measurement.at - waveform.delay;
          const expected = (level.offset + level.amplitude * Math.sin(2 * Math.PI * waveform.carrierFrequency * t + waveform.carrierPhase * Math.PI / 180 + waveform.modulationIndex * Math.sin(2 * Math.PI * waveform.signalFrequency * t + waveform.signalPhase * Math.PI / 180))) * (type === 'V' ? 0.5 : 1000);
          const analyticError = close(actual, expected);
          expect(data.corners[i].measurements[j].withinLimits).toBe(true);
          process.stdout.write(`SFFM ${type} corner=${i} t=${at} native=${reference} analytic=${expected} actual=${actual} nativeError=${error} analyticError=${analyticError}\n`);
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
    const good = { offset: 0, amplitude: 2 };
    const bad: unknown[] = [{ missing: good }, { Drive: good, DRIVE: good }, { RGround: good }, { 'bad name': good }, null, [],
      { Drive: null }, { Drive: [] }, { Drive: {} }, { Drive: { offset: 0 } }, { Drive: { amplitude: 1 } },
      { Drive: { ...good, carrierFrequency: 0 } }, { Drive: { offset: 0, amplitude: -1 } }, ...[NaN, Infinity, -Infinity, '1'].flatMap(v => [{ Drive: { offset: v, amplitude: 1 } }, { Drive: { offset: 0, amplitude: v } }])];
    const result = await executeTool('spice_corners', { request: request(), measurement, corners: [...bad.map((sffmSources, i) => ({ name: `bad${i}`, sffmSources })), { name: 'good', sffmSources: { drive: good } }] });
    const data = result.structuredContent as { corners: unknown[]; summary: unknown };
    bad.forEach((_, i) => expect(data.corners[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
    expect(data.corners[bad.length]).toMatchObject({ status: 'complete' });
    expect(data.summary).toMatchObject({ min: { name: 'good' }, max: { name: 'good' }, spread: 0 });
  });

  it('rejects ambiguous and wrong-waveform targets and non-native inputs', async () => {
    const duplicate = request();
    duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', waveform));
    const wrong = request();
    wrong.input.document.circuit.components[0].params.waveform = 'sin';
    for (const req of [duplicate, wrong]) {
      const result = await executeTool('spice_corners', { request: req, measurement, corners: [{ name: 'bad', sffmSources: { Drive: { offset: 0, amplitude: 2 } } }] });
      expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] } });
    }
    const text = { apiVersion: '1', input: { format: 'spice', source: '* test\nV1 out 0 1\nR1 out 0 1k\n.tran 1u 1m\n.end' } };
    const circuit = { apiVersion: '1', input: { format: 'circuit-json', circuit: [] } };
    for (const [req, format] of [[text, 'spice'], [circuit, 'circuit-json']] as const) {
      const result = await runCorners({ measurement, corners: [{ name: 'bad', sffmSources: {} }] }, req as SimulationRequestV1, format, async () => { throw new Error('unexpected execution'); }, () => {});
      expect(result).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
  });

  it('preserves timing, unrelated data, input, and quota and deadline enforcement', async () => {
    const req = { ...request(), options: { temperature: 40 } };
    const args = { request: req, measurement, corners: [{ name: 'both', sffmSources: { drive: { offset: -2, amplitude: 3 } }, components: { rground: 2000 } }] };
    const before = structuredClone(args);
    freeze(args);
    let observed: SimulationRequestV1 | undefined;
    const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      observed = changed;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'complete' });
    const expected = structuredClone(before.request);
    Object.assign(expected.input.document.circuit.components[0].params, { offset: -2, amplitude: 3 });
    expected.input.document.circuit.components[2].params.resistance = 2000;
    expect(observed).toEqual(expected);
    expect(args).toEqual(before);
    expect(await executeTool('spice_corners', args, { limits: { ...DEFAULT_MCP_LIMITS, maxSerializedResultBytes: 50 } })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
    const deadline = { code: 'RESOURCE_LIMIT', details: { limit: 'maxWallTimeMs' } };
    let checks = 0;
    await expect(runCorners(args, req as SimulationRequestV1, 'spice-ts', async () => { throw new Error('unexpected execution'); }, () => { if (++checks === 2) throw deadline; })).rejects.toBe(deadline);
  });
});