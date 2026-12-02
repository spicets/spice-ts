import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createMcpServer } from './index.js';
import { executeTool } from './server.js';
import { runCorners } from './corners.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 130, signalFrequency: 30, modulationIndex: 1.2, delay: 0.0005, signalPhase: 25, carrierPhase: 40, dc: 0.25 };
const request = (type: string, override: Record<string, number> = {}) => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'I' ? '0' : 'drive', type === 'I' ? 'out' : '0', { ...waveform, ...override }),
    ...(type === 'V' ? [component('R', 'RLoad', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RGround', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.000001, stopTime: 0.005 }],
} } });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const normalized = (actual: number, expected: number) => Math.abs(actual - expected) / Math.max(1, Math.abs(expected));
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

describe('SFFM frequency and modulation corners', () => {
  it.each(['V', 'I'])('matches independent native and analytic %s results through MCP', async type => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'sffm-modulation-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      const amplitude = type === 'V' ? 1 : 0.001;
      const levels = [
        { offset: 0, amplitude, carrierFrequency: 170, signalFrequency: 20, modulationIndex: 0.4 },
        { offset: 0, amplitude, carrierFrequency: 90, signalFrequency: 70, modulationIndex: 2 },
      ];
      const measurements = [0.002, 0.003].map((at, i) => ({ id: `v${i}`, measurement: { ...measurement, at }, limits: { min: -10, max: 10 } }));
      const args = { request: request(type), measurements, corners: levels.map((v, i) => ({ name: `c${i}`, sffmSources: { dRiVe: v } })) };
      const before = structuredClone(args); freeze(args);
      expect(validate(args).valid).toBe(true);
      for (const bad of [{ carrierFrequency: 0 }, { signalFrequency: -1 }, { modulationIndex: -1 }, { extra: 1 }]) {
        expect(validate({ ...args, corners: [{ name: 'bad', sffmSources: { Drive: { offset: 0, amplitude, ...bad } } }] }).valid).toBe(false);
      }
      const result = await client.callTool({ name: 'spice_corners', arguments: args });
      const data = result.structuredContent as { corners: { status: string; measurements: { value: number; withinLimits: boolean }[] }[]; summaries: { id: string; summary: { spread: number } }[] };
      let maxCoreError = 0, maxAnalyticError = 0;
      for (const [i, level] of levels.entries()) {
        expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
        const direct = await simulateProtocolV1(request(type, level) as SimulationRequestV1);
        const trace = direct.analyses[0];
        if (trace.type !== 'tran') throw new Error('Expected transient result');
        for (const [j, sample] of measurements.entries()) {
          const at = sample.measurement.at;
          const upper = trace.timeS.findIndex(t => t >= at); expect(upper).toBeGreaterThan(0);
          const lo = upper - 1, fraction = (at - trace.timeS[lo]) / (trace.timeS[upper] - trace.timeS[lo]);
          const core = trace.voltagesV.out[lo] + fraction * (trace.voltagesV.out[upper] - trace.voltagesV.out[lo]);
          const t = at - waveform.delay;
          const analytic = (level.offset + level.amplitude * Math.sin(2 * Math.PI * level.carrierFrequency * t + waveform.carrierPhase * Math.PI / 180 + Math.min(level.modulationIndex, level.carrierFrequency / level.signalFrequency) * Math.sin(2 * Math.PI * level.signalFrequency * t + waveform.signalPhase * Math.PI / 180))) * (type === 'V' ? 0.5 : 1000);
          const actual = data.corners[i].measurements[j].value;
          const coreError = normalized(actual, core), analyticError = normalized(actual, analytic);
          maxCoreError = Math.max(maxCoreError, coreError); maxAnalyticError = Math.max(maxAnalyticError, analyticError);
          process.stdout.write(`SFFM ${type} corner=${i} t=${at} core=${core} analytic=${analytic} actual=${actual} coreError=${coreError} analyticError=${analyticError}\n`);
          expect(coreError).toBeLessThanOrEqual(1e-6); expect(analyticError).toBeLessThanOrEqual(1e-6);
          expect(data.corners[i].measurements[j].withinLimits).toBe(true);
        }
      }
      process.stdout.write(`SFFM ${type} maxCoreError=${maxCoreError} maxAnalyticError=${maxAnalyticError}\n`);
      expect(data.summaries).toHaveLength(2); expect(data.summaries[0].summary.spread).toBeGreaterThan(0);
      expect(data.corners[0].measurements[0].value).not.toBe(data.corners[1].measurements[0].value);
      expect(args).toEqual(before);
      expect((await client.callTool({ name: 'spice_corners', arguments: args })).structuredContent).toEqual(result.structuredContent);
      const scalar = await client.callTool({ name: 'spice_corners', arguments: { request: before.request, measurement, corners: before.corners } });
      expect(scalar.structuredContent).toMatchObject({ corners: [{ status: 'complete' }, { status: 'complete' }], summary: { min: expect.any(Object), max: expect.any(Object), spread: expect.any(Number) } });
    } finally { await client.close(); await server.close(); }
  });

  it('preserves every omitted field for partial modulation overrides', async () => {
    const req = request('V');
    const before = structuredClone(req); freeze(req);
    for (const partial of [{ carrierFrequency: 180 }, { signalFrequency: 55 }, { modulationIndex: 0 }]) {
      let observed: SimulationRequestV1 | undefined;
      const args = { measurement, corners: [{ name: 'partial', sffmSources: { DRIVE: { offset: 0, amplitude: 1, ...partial } } }] };
      const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
        observed = changed;
        return executeTool('spice_measure', { request: changed, measurements: list });
      }, () => {});
      expect(result.corners[0]).toMatchObject({ status: 'complete' });
      const expected = structuredClone(before);
      Object.assign(expected.input.document.circuit.components[0].params, partial);
      expect(observed).toEqual(expected);
      expect(req).toEqual(before);
    }
  });

  it('isolates invalid modulation values and leaves a valid corner', async () => {
    const good = { offset: 0, amplitude: 1 };
    const bad: unknown[] = ['carrierFrequency', 'signalFrequency'].flatMap(k => [0, -1, NaN, Infinity, -Infinity, '1'].map(v => ({ Drive: { ...good, [k]: v } })));
    bad.push(...[-1, NaN, Infinity, -Infinity, '1'].map(v => ({ Drive: { ...good, modulationIndex: v } })));
    bad.push({ Drive: { ...good, extra: 1 } }, { Drive: good, DRIVE: good }, { RGround: good });
    const result = await executeTool('spice_corners', { request: request('V'), measurement, corners: [...bad.map((sffmSources, i) => ({ name: `bad${i}`, sffmSources })), { name: 'good', sffmSources: { drive: { ...good, modulationIndex: 0 } } }] });
    const data = result.structuredContent as { corners: unknown[] };
    bad.forEach((_, i) => expect(data.corners[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
    expect(data.corners[bad.length]).toMatchObject({ status: 'complete' });
  });
});