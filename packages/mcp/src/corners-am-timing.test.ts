import { expect, it } from 'vitest';
import { executeTool } from './server.js';
import { runCorners } from './corners.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const original = { waveform: 'am', offset: 0, carrierAmplitude: 1, modulationAmplitude: 0.4, modulationFrequency: 30, carrierFrequency: 130, delay: 0.0005, modulationPhase: 25, carrierPhase: 40, dc: 0.25 };
const deck = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...original }),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.000001, stopTime: 0.005 }],
} } });
const measure = (at: number) => ({ kind: 'at', signal: 'v(out)', analysis: 0, at });

it('accepts native AM timing overrides through the public tool', async () => {
  const result = await executeTool('spice_corners', { request: deck(), measurement: measure(0.002), corners: [
    { name: 'timed', amSources: { drive: { offset: 0, carrierAmplitude: 1, delay: 0.001, modulationPhase: -35, carrierPhase: 50 } } },
  ] });
  expect(result.structuredContent).toMatchObject({ corners: [{ status: 'complete', value: expect.any(Number) }] });
});

it.each(['V', 'I'])('matches analytic %s samples, replay, and summaries', async type => {
  const scale = type === 'V' ? 1 : 0.001;
  const overrides = [
    { offset: 0.1 * scale, carrierAmplitude: scale, delay: 0.001, modulationPhase: -35, carrierPhase: 50 },
    { offset: -0.1 * scale, carrierAmplitude: scale, delay: 0.0007, modulationPhase: 60, carrierPhase: -45 },
    { offset: 0, carrierAmplitude: scale, delay: 0.0015, modulationPhase: -75, carrierPhase: -20 },
  ];
  const measurements = [0.0003, 0.002, 0.003].map((at, i) => ({ id: `m${i}`, measurement: measure(at) }));
  const request = deck(type);
  request.input.document.circuit.components[0].params.modulationAmplitude = 0.4 * scale;
  const args = { request, measurements, corners: overrides.map((value, i) => ({ name: `c${i}`, amSources: { dRiVe: value } })) };
  const before = structuredClone(args);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: 'am-timing', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const schema = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!.inputSchema;
    expect(new AjvJsonSchemaValidator().getValidator(schema)(args).valid).toBe(true);
    const result = await executeTool('spice_corners', args);
    const data = result.structuredContent as { corners: { status: string; measurements: { value: number }[] }[]; summaries: { summary: { min: { name: string; value: number }; max: { name: string; value: number }; spread: number } }[] };
    let maxError = 0, samples = 0;
    for (const [i, override] of overrides.entries()) {
      expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
      const replay = structuredClone(request);
      Object.assign(replay.input.document.circuit.components[0].params, override);
      const direct = await executeTool('spice_measure', { request: replay, measurements: measurements.map(m => m.measurement) });
      const values = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
      for (const [j, value] of values.entries()) expect(data.corners[i].measurements[j].value).toBeCloseTo(value.value, 12);
      const simulation = await simulateProtocolV1(replay as SimulationRequestV1);
      const trace = simulation.analyses[0];
      if (trace.type !== 'tran') throw new Error('Expected transient');
      // I flows from ground to out, so v(out)/1000 is the injected current.
      for (const target of [0.0003, 0.0006, 0.0018, 0.0022, 0.0028, 0.0033]) {
        const index = trace.timeS.findIndex(t => t >= target);
        expect(index).toBeGreaterThan(0);
        const t = trace.timeS[index] - override.delay;
        const expected = t <= 0 ? 0 : override.offset + (override.carrierAmplitude + 0.4 * scale * Math.sin(2 * Math.PI * 30 * t + override.modulationPhase * Math.PI / 180)) * Math.sin(2 * Math.PI * 130 * t + override.carrierPhase * Math.PI / 180);
        const actual = trace.voltagesV.out[index] / (type === 'V' ? 1 : 1000);
        const error = Math.abs(expected - actual); samples++; maxError = Math.max(maxError, error);
        process.stdout.write(`AM timing ${type} c${i} t=${trace.timeS[index]} expected=${expected} actual=${actual} error=${error}\n`);
        expect(error).toBeLessThanOrEqual(type === 'V' ? 1e-8 : 1e-10);
      }
    }
    process.stdout.write(`AM timing ${type} samples=${samples} maxError=${maxError}\n`);
    for (const [j, entry] of data.summaries.entries()) {
      const values = data.corners.map(c => c.measurements[j].value);
      expect(entry.summary).toMatchObject({ min: { name: `c${values.indexOf(Math.min(...values))}`, value: Math.min(...values) }, max: { name: `c${values.indexOf(Math.max(...values))}`, value: Math.max(...values) }, spread: Math.max(...values) - Math.min(...values) });
    }
    expect(data.summaries).toHaveLength(3);
    expect((await executeTool('spice_corners', args)).structuredContent).toEqual(result.structuredContent);
    expect(args).toEqual(before);
  } finally { await client.close(); await server.close(); }
}, 30000);

it.each(['V', 'I'].flatMap(type => ['modulationPhase', 'carrierPhase'].map(field => ({ type, field }))))('handles extreme finite $type $field overrides like their equivalent angle', async ({ type, field }) => {
  const scale = type === 'V' ? 1 : 0.001;
  const request = deck(type);
  request.input.document.circuit.components[0].params.modulationAmplitude = 0.4 * scale;
  for (const phase of [1e308, -1e308, Number.MAX_VALUE, -Number.MAX_VALUE]) {
    const base = { offset: 0, carrierAmplitude: scale };
    const result = await executeTool('spice_corners', { request, measurement: measure(0.002), corners: [
      { name: 'extreme', amSources: { Drive: { ...base, [field]: phase } } },
      { name: 'reduced', amSources: { Drive: { ...base, [field]: phase % 360 } } },
    ] });
    const data = result.structuredContent as { corners: { status: string; value: number }[] };
    expect(data.corners[0].status, JSON.stringify(result)).toBe('complete');
    expect(data.corners[1].status, JSON.stringify(result)).toBe('complete');
    expect(Number.isFinite(data.corners[0].value)).toBe(true);
    expect(data.corners[0].value).toBeCloseTo(data.corners[1].value, 10);
  }
}, 30000);

it('preserves untouched fields and omitted defaults through the runner', async () => {
  for (const defaults of [false, true]) {
    const request = deck();
    if (defaults) request.input.document.circuit.components[0].params = { waveform: 'am', offset: 0, carrierAmplitude: 1, dc: 0.25 } as typeof original;
    const before = structuredClone(request);
    for (const change of [{ delay: 0.001 }, { modulationPhase: -35 }, { carrierPhase: 50 }]) {
      let observed: SimulationRequestV1 | undefined;
      const result = await runCorners({ measurement: measure(0.002), corners: [{ name: 'partial', amSources: { DRIVE: { offset: 0, carrierAmplitude: 1, ...change } } }] }, request as SimulationRequestV1, 'spice-ts', async (changed, list) => {
        observed = changed;
        return executeTool('spice_measure', { request: changed, measurements: list });
      }, () => {});
      expect(result.corners[0]).toMatchObject({ status: 'complete' });
      const expected = structuredClone(before);
      Object.assign(expected.input.document.circuit.components[0].params, change);
      expect(observed).toEqual(expected);
      expect(request).toEqual(before);
    }
  }
});

it('rejects invalid timing and targets before simulation', async () => {
  const good = { offset: 0, carrierAmplitude: 1 };
  const invalid = [
    ...['delay', 'modulationPhase', 'carrierPhase'].flatMap(k => [NaN, Infinity, -Infinity, '1'].map(v => ({ Drive: { ...good, [k]: v } }))),
    { Drive: { ...good, delay: -1 } }, { missing: good }, { Drive: good, DRIVE: good }, { RLoad: good },
  ];
  const request = deck();
  const wrong = deck(); wrong.input.document.circuit.components[0].params.waveform = 'sin';
  const duplicate = deck(); duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', original));
  let runs = 0;
  for (const [input, overrides] of [[request, invalid], [wrong, [{ Drive: good }]], [duplicate, [{ Drive: good }]]] as const) {
    const result = await runCorners({ measurement: measure(0.002), corners: overrides.map((amSources, i) => ({ name: `bad${i}`, amSources })) }, input as SimulationRequestV1, 'spice-ts', async () => { runs++; throw new Error('unexpected simulation'); }, () => {});
    result.corners.forEach(c => expect(c).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
  }
  expect(runs).toBe(0);
});
