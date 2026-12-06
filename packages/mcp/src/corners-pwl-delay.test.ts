import { expect, it } from 'vitest';
import { executeTool } from './server.js';
import { runCorners, cornersProperties } from './corners.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const deck = (type = 'V') => {
  const scale = type === 'V' ? 1 : 0.001;
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
      component(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', { waveform: 'pwl', points: [{ time: 0, value: 0 }, { time: 0.001, value: scale }, { time: 0.002, value: 0 }], delay: 0.0001, repeat: 0, dc: 0 }),
      component('R', 'RLoad', 'out', '0', { resistance: 1000 }),
    ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.004 }],
  } } };
};
const measure = (at: number) => ({ kind: 'at', signal: 'v(out)', analysis: 0, at });

it.each(['V', 'I'])('replays native %s delay corners independently', async type => {
  const request = deck(type);
  const scale = type === 'V' ? 1 : 0.001;
  const overrides = [{ delay: 0.0004 }, { delay: 0 }, { delay: 0.0004, points: [{ time: 0, value: 0 }, { time: 0.001, value: 2 * scale }, { time: 0.002, value: 0 }] }];
  const times = [0.0002, 0.0004, 0.0006, 0.001, 0.0027, 0.0034];
  const measurements = times.map((at, i) => ({ id: `m${i}`, measurement: measure(at) }));
  const args = { request, measurements, corners: overrides.map((value, i) => ({ name: `c${i}`, pwlSources: { dRiVe: value } })) };
  const before = structuredClone(args);
  const schema = { type: 'object', properties: { corners: cornersProperties.corners }, required: ['corners'] };
  expect(new AjvJsonSchemaValidator().getValidator(schema)(args).valid).toBe(true);
  const result = await executeTool('spice_corners', args);
  const data = result.structuredContent as { corners: { status: string; measurements: { value: number }[] }[] };
  let maxError = 0, samples = 0;
  for (const [i, override] of overrides.entries()) {
    expect(data.corners[i].status, JSON.stringify(result)).toBe('complete');
    const replay = structuredClone(request);
    Object.assign(replay.input.document.circuit.components[0].params, override);
    const direct = await executeTool('spice_measure', { request: replay, measurements: measurements.map(m => m.measurement) });
    const values = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
    values.forEach((value, j) => { const error = Math.abs(data.corners[i].measurements[j].value - value.value); maxError = Math.max(maxError, error); samples++; expect(error).toBeLessThanOrEqual(1e-12); });
    let changedRequest: SimulationRequestV1 | undefined;
    await runCorners({ measurement: measure(0.001), corners: [args.corners[i]] }, request as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      changedRequest = changed;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(changedRequest).toEqual(replay);
    const [sim, changedSim] = await Promise.all([simulateProtocolV1(replay as SimulationRequestV1), simulateProtocolV1(changedRequest!)]);
    const trace = sim.analyses[0];
    const changedTrace = changedSim.analyses[0];
    expect(trace.type).toBe('tran');
    if (trace.type !== 'tran' || changedTrace.type !== 'tran') throw new Error('Expected transient');
    expect(trace.timeS.length).toBeGreaterThan(0);
    expect(changedTrace.timeS).toEqual(trace.timeS);
    expect(changedTrace.voltagesV.out).toEqual(trace.voltagesV.out);
    process.stdout.write(`PWL delay ${type} c${i} waveform samples=${trace.timeS.length} maxError=0\n`);
  }
  process.stdout.write(`PWL delay ${type} replay samples=${samples} maxError=${maxError}\n`);
  expect(args).toEqual(before);
}, 30000);

it('rejects invalid overrides without simulation or mutation', async () => {
  const request = deck(); const before = structuredClone(request);
  const invalid = [{ Drive: {} }, ...[-1, NaN, Infinity, -Infinity, '1'].map(delay => ({ Drive: { delay } })), { missing: { delay: 0 } }, { Drive: { delay: 0 }, DRIVE: { delay: 0 } }, { Drive: { delay: 0, repeat: 0 } }, { Drive: { delay: 0, v1: 1 } }, { Drive: { delay: 0 }, missing: { delay: 0 } }];
  let calls = 0;
  const result = await runCorners({ measurement: measure(0.001), corners: invalid.map((pwlSources, i) => ({ name: `bad${i}`, pwlSources })) }, request as SimulationRequestV1, 'spice-ts', async () => { calls++; throw new Error('unexpected'); }, () => {});
  result.corners.forEach(c => expect(c).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } }));
  expect(calls).toBe(0); expect(request).toEqual(before);
  const wrong = deck(); wrong.input.document.circuit.components[0].params.waveform = 'sin';
  const duplicate = deck(); duplicate.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', { waveform: 'pwl' }));
  const text = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\n.end' } };
  for (const input of [wrong, duplicate, text]) {
    const response = await runCorners({ measurement: measure(0.001), corners: [{ name: 'bad', pwlSources: { Drive: { delay: 0 } } }] }, input as SimulationRequestV1, input.input.format as 'spice' | 'spice-ts', async () => { calls++; throw new Error('unexpected'); }, () => {});
    expect(response.corners[0]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
  }
  expect(calls).toBe(0);
});
