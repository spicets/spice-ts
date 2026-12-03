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
const waveform = { waveform: 'am', offset: 0, carrierAmplitude: 1, modulationAmplitude: 0.4, modulationFrequency: 30, carrierFrequency: 130, delay: 0.0005, modulationPhase: 25, carrierPhase: 40, dc: 0.25 };
const request = (type: string, override: Record<string, unknown> = {}) => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'I' ? '0' : 'drive', type === 'I' ? 'out' : '0', { ...waveform, ...override }),
    ...(type === 'V' ? [component('R', 'RLoad', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RGround', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.000001, stopTime: 0.005 }],
} } });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

describe('AM modulation corners', () => {
  it.each(['V', 'I'])('matches analytic and direct native %s waveforms through MCP', async type => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'am-modulation-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!;
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      const carrierAmplitude = type === 'V' ? 1 : 0.001;
      const modulationAmplitude = type === 'V' ? 0.4 : 0.0004;
      const base = { offset: 0, carrierAmplitude, modulationAmplitude, modulationFrequency: 30, carrierFrequency: 130 };
      const levels = [base, { ...base, modulationAmplitude: 0 }, { ...base, modulationFrequency: 70 }, { ...base, carrierFrequency: 170 }];
      const measurements = [0.002, 0.003].map((at, i) => ({ id: `v${i}`, measurement: { ...measurement, at }, limits: { min: -10, max: 10 } }));
      const args = { request: request(type), measurements, corners: levels.map((v, i) => ({ name: `c${i}`, amSources: { dRiVe: v } })) };
      const before = structuredClone(args); freeze(args);
      expect(validate(args).valid).toBe(true);
      for (const bad of [{ carrierFrequency: 0 }, { modulationFrequency: -1 }, { modulationAmplitude: -1 }, { extra: 1 }]) {
        expect(validate({ ...args, corners: [{ name: 'bad', amSources: { Drive: { offset: 0, carrierAmplitude, ...bad } } }] }).valid).toBe(false);
      }
      const result = await client.callTool({ name: 'spice_corners', arguments: args });
      const data = result.structuredContent as { corners: { status: string; measurements: { value: number; withinLimits: boolean }[] }[]; summaries: { id: string; summary: { spread: number } }[] };
      let maxNativeError = 0, maxAnalyticError = 0;
      for (const [i, level] of levels.entries()) {
        expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
        const direct = await simulateProtocolV1(request(type, level) as SimulationRequestV1);
        const trace = direct.analyses[0];
        if (trace.type !== 'tran') throw new Error('Expected transient result');
        for (const [j, sample] of measurements.entries()) {
          const at = sample.measurement.at;
          const upper = trace.timeS.findIndex(t => t >= at); expect(upper).toBeGreaterThan(0);
          const lo = upper - 1, fraction = (at - trace.timeS[lo]) / (trace.timeS[upper] - trace.timeS[lo]);
          const native = trace.voltagesV.out[lo] + fraction * (trace.voltagesV.out[upper] - trace.voltagesV.out[lo]);
          const t = at - waveform.delay;
          // I is oriented from ground to out, so Ohm's law gives positive voltage for positive current.
          const analytic = (level.offset + (level.carrierAmplitude + level.modulationAmplitude * Math.sin(2 * Math.PI * level.modulationFrequency * t + waveform.modulationPhase * Math.PI / 180)) * Math.sin(2 * Math.PI * level.carrierFrequency * t + waveform.carrierPhase * Math.PI / 180)) * (type === 'V' ? 0.5 : 1000);
          const actual = data.corners[i].measurements[j].value;
          const nativeError = Math.abs(actual - native), analyticError = Math.abs(actual - analytic);
          maxNativeError = Math.max(maxNativeError, nativeError); maxAnalyticError = Math.max(maxAnalyticError, analyticError);
          process.stdout.write(`AM ${type} corner=${i} t=${at} native=${native} analytic=${analytic} actual=${actual} nativeError=${nativeError} analyticError=${analyticError}\n`);
          expect(nativeError).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(native) * 1e-6));
          expect(analyticError).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(analytic) * 1e-6));
          expect(data.corners[i].measurements[j].withinLimits).toBe(true);
        }
      }
      process.stdout.write(`AM ${type} maxNativeError=${maxNativeError} maxAnalyticError=${maxAnalyticError}\n`);
      for (let i = 1; i < levels.length; i++) expect(data.corners[i].measurements[0].value).not.toBe(data.corners[0].measurements[0].value);
      expect(data.summaries).toHaveLength(2);
      for (const [j, summary] of data.summaries.entries()) {
        const values = data.corners.map(c => c.measurements[j].value);
        expect(summary.id).toBe(`v${j}`);
        expect(summary.summary).toMatchObject({ min: { name: `c${values.indexOf(Math.min(...values))}`, value: Math.min(...values) }, max: { name: `c${values.indexOf(Math.max(...values))}`, value: Math.max(...values) }, spread: Math.max(...values) - Math.min(...values) });
      }
      expect(args).toEqual(before);
      expect((await client.callTool({ name: 'spice_corners', arguments: args })).structuredContent).toEqual(result.structuredContent);
      const scalar = await client.callTool({ name: 'spice_corners', arguments: { request: before.request, measurement, corners: before.corners } });
      expect(scalar.structuredContent).toMatchObject({ corners: levels.map(() => ({ status: 'complete' })), summary: { min: expect.any(Object), max: expect.any(Object), spread: expect.any(Number) } });
      expect((scalar.structuredContent as { summary: unknown }).summary).toEqual(data.summaries[0].summary);
    } finally { await client.close(); await server.close(); }
  }, 30000);

  it('preserves omitted fields, defaults, explicit source properties and the caller input', async () => {
    for (const defaults of [false, true]) {
      const req = request('V');
      if (defaults) req.input.document.circuit.components[0].params = { waveform: 'am', offset: 0, carrierAmplitude: 1, dc: 0.25 };
      const before = structuredClone(req); freeze(req);
      for (const partial of [{ carrierFrequency: 180 }, { modulationFrequency: 55 }, { modulationAmplitude: 0 }]) {
        let observed: SimulationRequestV1 | undefined;
        const args = { measurement, corners: [{ name: 'partial', amSources: { DRIVE: { offset: 0, carrierAmplitude: 1, ...partial } } }] };
        const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
          observed = changed;
          return executeTool('spice_measure', { request: changed, measurements: list });
        }, () => {});
        expect(result.corners[0]).toMatchObject({ status: 'complete' });
        const expected = structuredClone(before);
        Object.assign(expected.input.document.circuit.components[0].params, partial);
        expect(observed).toEqual(expected); expect(req).toEqual(before);
      }
    }
  });

  it('rejects invalid overrides before running their corners', async () => {
    const good = { offset: 0, carrierAmplitude: 1 };
    const bad: unknown[] = ['carrierFrequency', 'modulationFrequency'].flatMap(k => [0, -1, NaN, Infinity, -Infinity, '1'].map(v => ({ Drive: { ...good, [k]: v } })));
    bad.push(...[-1, NaN, Infinity, -Infinity, '1'].map(v => ({ Drive: { ...good, modulationAmplitude: v } })));
    bad.push({ Drive: { ...good, extra: 1 } }, { Drive: good, DRIVE: good }, { RGround: good }, { missing: good });
    let executions = 0;
    const req = request('V');
    const duplicate = request('V'); duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', waveform));
    const wrong = request('V'); wrong.input.document.circuit.components[0].params.waveform = 'sin';
    for (const [input, overrides] of [[req, bad], [duplicate, [{ Drive: good }]], [wrong, [{ Drive: good }]]] as const) {
      const result = await runCorners({ measurement, corners: overrides.map((amSources, i) => ({ name: `bad${i}`, amSources })) }, input as SimulationRequestV1, 'spice-ts', async () => { executions++; throw new Error('unexpected execution'); }, () => {});
      result.corners.forEach(c => expect(c).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
    }
    const text = { apiVersion: '1', input: { format: 'spice', source: '* test\n.end' } };
    const result = await runCorners({ measurement, corners: [{ name: 'bad', amSources: { Drive: good } }] }, text as SimulationRequestV1, 'spice', async () => { executions++; throw new Error('unexpected execution'); }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
    expect(executions).toBe(0);
  });
});