import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import { executeProtocolV1 } from './envelopes.js';
import { protocolSchemasV1 } from './wire/schemas.js';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { simulateProtocolV1 } from './adapter.js';
import type { SimulationRequestV1 } from './types.js';

const component = (type: string, name: string, nets: string[], params: Record<string, unknown>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
function request(measurements: unknown[]): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'ref'], components: [
      component('V', 'V1', ['in', '0'], { waveform: 'pwl', points: '0:0,0.000001:1,0.000002:0,0.000003:1,0.000004:0' }),
      component('R', 'R1', ['in', '0'], { resistance: 1000 }),
      component('V', 'V2', ['ref', '0'], { dc: 0.25 }),
    ] }, analyses: [{ type: 'tran', timestep: 0.0000001, stopTime: 0.000004, measurements } as never],
  } } } as SimulationRequestV1;
}
const deck = 'V1 in 0 PWL(0 0 1u 1 2u 0 3u 1 4u 0)\nR1 in 0 1000\nV2 ref 0 0.25\n.tran 0.1u 4u';

describe('native transient WHEN measurements', () => {
  it('returns the absolute rising crossing time like the core text evaluator', async () => {
    const text = await simulate(parseTitleless(`${deck}\n.meas tran edge when v(in)=0.5 rise=1`));
    const result = await simulateProtocolV1(request([{ name: 'edge', kind: 'when', crossing: { vector: 'v(in)', value: 0.5, rise: 1 } }]));
    const measurements = (result.analyses[0] as { measurements: { name: string; value: number }[] }).measurements;
    expect(text.measurements?.[0]?.status).toBe('ok');
    expect(measurements[0]?.value).toBe(text.measurements?.[0]?.value);
    expect(Math.abs(measurements[0]!.value - 0.0000005)).toBeLessThanOrEqual(1e-9);
  });
  it.each([
    [{ vector: 'v(in)', value: 0.5, fall: 1 }, 'v(in)=0.5 fall=1', 1.5e-6],
    [{ vector: 'v(in)', value: 0.5, cross: 2 }, 'v(in)=0.5 cross=2', 1.5e-6],
    [{ vector: 'v(in)', value: 0.5, rise: 2 }, 'v(in)=0.5 rise=2', 2.5e-6],
    [{ vector: 'v(in)', value: 0.5, fall: 'last' }, 'v(in)=0.5 fall=last', 3.5e-6],
    [{ vector: 'v(in)', value: 0.5, rise: 1, td: 1e-6 }, 'v(in)=0.5 rise=1 td=0.000001', 2.5e-6],
    [{ vector: 'v(in,ref)', value: 0.25, rise: 1 }, 'v(in,ref)=0.25 rise=1', 0.5e-6],
    [{ vector: 'i(v1)', value: -0.0005, fall: 1 }, 'i(v1)=-0.0005 fall=1', 0.5e-6],
  ])('matches text and analytical crossing %#', async (crossing, condition, expected) => {
    const text = await simulate(parseTitleless(`${deck}\n.meas tran edge when ${condition}`));
    const result = await simulateProtocolV1(request([{ name: 'edge', kind: 'when', crossing }]));
    const actual = (result.analyses[0] as { measurements: { value: number }[] }).measurements[0]!.value;
    expect(text.measurements?.[0]?.status).toBe('ok');
    expect(actual).toBe(text.measurements![0]!.value);
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9);
  });

  it('preserves the core no-crossing diagnostic', async () => {
    const text = await simulate(parseTitleless(`${deck}\n.meas tran missing when v(in)=2 rise=1`));
    const result = await simulateProtocolV1(request([{ name: 'missing', kind: 'when', crossing: { vector: 'v(in)', value: 2, rise: 1 } }]));
    expect(text.measurements?.[0]?.status).toBe('failed');
    expect(result.analyses[0]).toMatchObject({ measurements: [{ name: 'missing', diagnostic: { code: 'MEASUREMENT_FAILED', message: text.measurements![0]!.error } }] });
  });

  it.each([
    [{ vector: 'v(in', value: 0.5 }, '/crossing/vector'],
    [{ vector: 'v(in)', value: Infinity }, '/crossing/value'],
    [{ vector: 'v(in)', value: NaN }, '/crossing/value'],
    [{ vector: 'v(in)', value: 0.5, td: Infinity }, '/crossing/td'],
    [{ vector: 'v(in)', value: 0.5, td: NaN }, '/crossing/td'],
    [{ vector: 'v(in)', value: 0.5, rise: 0 }, '/crossing/rise'],
    [{ vector: 'v(in)', value: 0.5, fall: 1.5 }, '/crossing/fall'],
    [{ vector: 'v(in)', value: 0.5, cross: 'first' }, '/crossing/cross'],
    [{ vector: 'v(in)', value: 0.5, rise: 1, fall: 1 }, '/crossing'],
    [{ vector: 'v(in)', value: 0.5, rise: 1, cross: 1 }, '/crossing'],
    [{ vector: 'v(in)', value: 0.5, fall: 1, cross: 1 }, '/crossing'],
  ])('rejects invalid crossing %# at the precise path', async (crossing, path) => {
    expect(await executeProtocolV1(request([{ name: 'bad', kind: 'when', crossing }]))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: `/input/document/analyses/0/measurements/0${path}` } } });
  });

  it('accepts WHEN in the wire schema only for transient analyses', async () => {
    const ajv = new Ajv2020({ strict: true });
    for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);
    const id = 'https://spice-ts.dev/schemas/v1/simulation-request.schema.json';
    const input = request([{ name: 'edge', kind: 'when', crossing: { vector: 'v(in)', value: 0.5 } }]);
    expect(ajv.validate(id, input)).toBe(true);
    if (input.input.format !== 'spice-ts') throw new Error('native');
    for (const analysis of [
      { type: 'dc', source: 'V1', start: 0, stop: 1, step: 0.1 },
      { type: 'ac', variation: 'lin', points: 3, startFreq: 1, stopFreq: 10 },
    ]) {
      input.input.document.analyses[0] = { ...analysis, measurements: [{ name: 'edge', kind: 'when', crossing: { vector: 'v(in)', value: 0.5 } }] } as never;
      expect(ajv.validate(id, input)).toBe(false);
      expect(await executeProtocolV1(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: '/input/document/analyses/0/measurements/0/kind' } } });
    }
  });

});
