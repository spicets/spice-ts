import { expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool } from './server.js';
import { createMcpServer } from './index.js';
import { runCorners } from './corners.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const original = { waveform: 'sffm', offset: 0.1, amplitude: 1, carrierFrequency: 130, signalFrequency: 30, modulationIndex: 1.2, delay: 0.0005, signalPhase: 25, carrierPhase: 40, dc: 0.25 };
const deck = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { ...original }),
    component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.0000001, stopTime: 0.0045 }],
} } });
const times = [0.0002, 0.0004, 0.00049, 0.0006, 0.0009, 0.0011, 0.002, 0.003, 0.004];
const measurements = times.map((at, i) => ({ id: `m${i}`, measurement: { kind: 'at', signal: 'v(out)', analysis: 0, at } }));
const changes = [{ delay: 0 }, { signalPhase: -45 }, { carrierPhase: 450 }, { delay: 0.001, signalPhase: 390, carrierPhase: -60 }];
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
}

it.each(['V', 'I'])('runs %s timing corners through MCP against native and analytic values', async type => {
  const scale = type === 'V' ? 1 : 0.001;
  const request = deck(type);
  Object.assign(request.input.document.circuit.components[0].params, { offset: 0.1 * scale, amplitude: scale });
  const levels = { offset: 0.1 * scale, amplitude: scale };
  const args = { request, measurements, corners: changes.map((change, i) => ({ name: `c${i}`, sffmSources: { dRiVe: { ...levels, ...change } } })) };
  const before = structuredClone(args); freeze(args);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(); const client = new Client({ name: 'sffm-timing', version: '1' });
  await server.connect(st); await client.connect(ct);
  try {
    const schema = (await client.listTools()).tools.find(t => t.name === 'spice_corners')!.inputSchema;
    const validate = new AjvJsonSchemaValidator().getValidator(schema);
    expect(validate(args).valid).toBe(true);
    for (const [field, values] of Object.entries({ delay: [-1, '1'], signalPhase: ['1'], carrierPhase: ['1'], unknown: [1] })) {
      for (const value of values) expect(validate({ ...args, corners: [{ name: 'bad', sffmSources: { Drive: { ...levels, [field]: value } } }] }).valid).toBe(false);
    }
    const directTool = await executeTool('spice_corners', args);
    const result = await client.callTool({ name: 'spice_corners', arguments: args });
    expect(result.structuredContent).toEqual(directTool.structuredContent);
    const data = result.structuredContent as { corners: { status: string; measurements: { value: number; unit: string }[] }[]; summaries: unknown[] };
    let maxError = 0, maxNativeError = 0, maxExpected = 0, maxActual = 0, samples = 0;
    for (const [i, change] of changes.entries()) {
      expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
      const replay = deck(type);
      Object.assign(replay.input.document.circuit.components[0].params, levels, change);
      const sim = await simulateProtocolV1(replay as SimulationRequestV1);
      const trace = sim.analyses[0]; if (trace.type !== 'tran') throw new Error('Expected transient');
      const p = { ...original, ...levels, ...change };
      for (const [j, at] of times.entries()) {
        const upper = trace.timeS.findIndex(t => t >= at); expect(upper).toBeGreaterThan(0);
        const lo = upper - 1, fraction = (at - trace.timeS[lo]) / (trace.timeS[upper] - trace.timeS[lo]);
        const native = trace.voltagesV.out[lo] + fraction * (trace.voltagesV.out[upper] - trace.voltagesV.out[lo]);
        const t = at - p.delay;
        const analytic = (t <= 0 ? 0 : p.offset + p.amplitude * Math.sin(2 * Math.PI * p.carrierFrequency * t + p.carrierPhase * Math.PI / 180 + p.modulationIndex * Math.sin(2 * Math.PI * p.signalFrequency * t + p.signalPhase * Math.PI / 180))) * (type === 'V' ? 1 : 1000);
        const actual = data.corners[i].measurements[j].value;
        expect(data.corners[i].measurements[j].unit).toBe('V');
        const nativeError = Math.abs(actual - native); maxNativeError = Math.max(maxNativeError, nativeError);
        expect(nativeError).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(native));
        const error = Math.abs(actual - analytic); if (error > maxError) { maxError = error; maxExpected = analytic; maxActual = actual; } samples++;
        expect(error, `corner ${i} at ${at}: actual ${actual} expected ${analytic}`).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(analytic));
      }
    }
    process.stdout.write(`SFFM timing ${type}: samples=${samples} maxAbsoluteError=${maxError} expected=${maxExpected} actual=${maxActual} maxNativeError=${maxNativeError}\n`);
    expect(data.summaries).toHaveLength(times.length);
    expect((await executeTool('spice_corners', args)).structuredContent).toEqual(result.structuredContent);
    const scalar = await executeTool('spice_corners', { request, measurement: measurements[0].measurement, corners: args.corners });
    expect(scalar.structuredContent).toMatchObject({ corners: changes.map(() => ({ status: 'complete', value: expect.any(Number), unit: 'V' })), summary: { min: expect.any(Object), max: expect.any(Object) } });
    expect(args).toEqual(before);
  } finally { await client.close(); await server.close(); }
}, 60000);

it('preserves all omitted parameters and rejects invalid corners without simulating them', async () => {
  const request = deck();
  const good = { offset: original.offset, amplitude: original.amplitude };
  const invalid = [
    ...['delay', 'signalPhase', 'carrierPhase'].flatMap(k => [NaN, Infinity, -Infinity, '1'].map(v => ({ Drive: { ...good, [k]: v } }))),
    { Drive: { ...good, delay: -1 } }, { Drive: { ...good, unknown: 1 } }, { missing: good }, { Drive: good, DRIVE: good }, { RLoad: good },
  ];
  let runs = 0; const observed: SimulationRequestV1[] = [];
  const result = await runCorners({ measurement: measurements[0].measurement, corners: [...invalid.map((sffmSources, i) => ({ name: `bad${i}`, sffmSources })), ...changes.map((change, i) => ({ name: `good${i}`, sffmSources: { DRIVE: { ...good, ...change } } }))] }, request as SimulationRequestV1, 'spice-ts', async (changed, list) => {
    runs++; observed.push(changed); return executeTool('spice_measure', { request: changed, measurements: list });
  }, () => {});
  invalid.forEach((_, i) => expect(result.corners[i]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
  expect(runs).toBe(changes.length);
  changes.forEach((change, i) => {
    expect(result.corners[invalid.length + i]).toMatchObject({ status: 'complete' });
    const expected = structuredClone(request); Object.assign(expected.input.document.circuit.components[0].params, change);
    expect(observed[i]).toEqual(expected);
  });
});

it('rejects wrong waveform, ambiguous targets and text input before simulation', async () => {
  const good = { offset: 0, amplitude: 1, signalPhase: -45 };
  const wrong = deck(); wrong.input.document.circuit.components[0].params.waveform = 'sin';
  const duplicate = deck(); duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', original));
  const text = { apiVersion: '1', input: { format: 'spice', source: '* test\n.end' } };
  let runs = 0;
  for (const [request, format] of [[wrong, 'spice-ts'], [duplicate, 'spice-ts'], [text, 'spice']] as const) {
    const result = await runCorners({ measurement: measurements[0].measurement, corners: [{ name: 'bad', sffmSources: { Drive: good } }] }, request as SimulationRequestV1, format, async () => { runs++; throw new Error('unexpected simulation'); }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
  }
  expect(runs).toBe(0);
});
