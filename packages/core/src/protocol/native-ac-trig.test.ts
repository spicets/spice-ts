import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import { protocolSchemasV1 } from './wire/schemas.js';
import { executeProtocolV1 } from './envelopes.js';
import { simulateProtocolV1 } from './adapter.js';
import { parseTitleless } from '../parser/index.js';
import { simulate } from '../simulate.js';
import type { SimulationRequestV1 } from './types.js';

const deck = 'V1 in 0 AC 1\nC1 in mid 100n\nR2 mid 0 1k\nR1 mid out 1k\nC2 out 0 100n\n.ac dec 100 10 100000';
function request(measurements: unknown): SimulationRequestV1 {
  const component = (type: string, name: string, nets: string[], params: Record<string, string | number>) => ({ type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
  return { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'mid', 'out'], components: [component('V', 'V1', ['in', '0'], { waveform: 'ac', dc: 0, magnitude: 1 }), component('C', 'C1', ['in', 'mid'], { capacitance: 100e-9 }), component('R', 'R2', ['mid', '0'], { resistance: 1000 }), component('R', 'R1', ['mid', 'out'], { resistance: 1000 }), component('C', 'C2', ['out', '0'], { capacitance: 100e-9 })] }, analyses: [{ type: 'ac', variation: 'dec', points: 100, startFreq: 10, stopFreq: 100000, measurements } as never] } } };
}

describe('native AC TRIG/TARG', () => {
  it('matches SPICE text for band-pass crossings and signed reversal', async () => {
    const trig = { vector: 'vm(out)', value: 0.23570226039551584, rise: 1 };
    const targ = { vector: 'vm(out)', value: 0.23570226039551584, fall: 1 };
    const text = await simulate(parseTitleless(`${deck}\n.meas ac span trig vm(out) val=0.23570226039551584 rise=1 targ vm(out) val=0.23570226039551584 fall=1\n.meas ac reverse trig vm(out) val=0.23570226039551584 fall=1 targ vm(out) val=0.23570226039551584 rise=1`));
    console.log('text measurements:', JSON.stringify(text.measurements));
    expect(text.measurements?.map(m => m.status)).toEqual(['ok', 'ok']);
    const result = await simulateProtocolV1(request([{ name: 'span', kind: 'trig', trig, targ }, { name: 'reverse', kind: 'trig', trig: targ, targ: trig }]));
    if (result.analyses[0].type !== 'ac') throw new Error('AC request failed');
    const values = result.analyses[0].measurements!;
    values.forEach((m, i) => {
      if (!('value' in m)) throw new Error('measurement failed');
      expect(m.value).toBeCloseTo(text.measurements![i].value!, 8);
    });
    expect('value' in values[0] && values[0].value).toBeGreaterThan(0);
    expect('value' in values[1] && values[1].value).toBeLessThan(0);
    console.log('AC span native/text:', JSON.stringify(values), JSON.stringify(text.measurements));
  });
  it.each([
    ['cross', 1, 'cross', 2],
    ['rise', 'last', 'fall', 'last'],
    ['cross', 'last', 'cross', 1],
  ] as const)('matches crossing selection %s=%s and %s=%s', async (a, av, b, bv) => {
    const threshold = 0.23570226039551584;
    const trig = { vector: 'vm(out)', value: threshold, [a]: av };
    const targ = { vector: 'vm(out)', value: threshold, [b]: bv };
    const input = request([{ name: 'span', kind: 'trig', trig, targ }]);
    const ajv = new Ajv2020({ strict: true });
    for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-request.schema.json', input)).toBe(true);
    const text = await simulate(parseTitleless(`${deck}\n.meas ac span trig vm(out) val=${threshold} ${a}=${av} targ vm(out) val=${threshold} ${b}=${bv}`));
    const result = await simulateProtocolV1(input);
    const ac = result.analyses[0]; if (ac.type !== 'ac') throw new Error('ac');
    const value = ac.measurements![0]; if (!('value' in value)) throw new Error('crossing failed');
    expect(text.measurements![0].status).toBe('ok');
    expect(value.value).toBeCloseTo(text.measurements![0].value!, 8);
  });
  it.each([
    ['vdb(out)', -12, 'rise', 'fall'],
    ['vp(out)', 0, 'fall', 'fall'],
  ] as const)('accepts %s crossing vectors', async (vector, value, a, b) => {
    const trig = { vector, value, [a]: 1 };
    const targ = { vector, value, [b]: 1 };
    const text = await simulate(parseTitleless(`${deck}\n.meas ac span trig ${vector} val=${value} ${a}=1 targ ${vector} val=${value} ${b}=1`));
    const result = await simulateProtocolV1(request([{ name: 'span', kind: 'trig', trig, targ }]));
    const ac = result.analyses[0]; if (ac.type !== 'ac') throw new Error('ac');
    const m = ac.measurements![0]; if (!('value' in m)) throw new Error('crossing failed');
    expect(text.measurements![0].status).toBe('ok');
    expect(m.value).toBeCloseTo(text.measurements![0].value!, 8);
  });
  it.each(['trig', 'targ'] as const)('reports missing %s crossing', async missing => {
    const valid = { vector: 'vm(out)', value: 0.2, rise: 1 };
    const absent = { vector: 'vm(out)', value: 2, fall: 1 };
    const result = await simulateProtocolV1(request([{ name: 'missing', kind: 'trig', trig: missing === 'trig' ? absent : valid, targ: missing === 'targ' ? absent : valid }]));
    expect(result.analyses[0]).toMatchObject({ measurements: [{ name: 'missing', diagnostic: { code: 'MEASUREMENT_FAILED' } }] });
  });
  it.each([
    [{ vector: 'v(out)', value: 1, rise: 1 }, '/trig/vector'],
    [{ vector: 'vm(out)', value: Infinity, rise: 1 }, '/trig/value'],
    [{ vector: 'vm(out)', value: 1, rise: 0 }, '/trig/rise'],
    [{ vector: 'vm(out)', value: 1, rise: 1, fall: 1 }, '/trig'],
    [{ vector: 'vm(out)', value: 1, cross: 1.5 }, '/trig/cross'],
    [{ vector: 'vm(out)', value: 1, fall: 1, extra: 1 }, '/trig/extra'],
  ])('rejects malformed crossing %#', async (trig, suffix) => {
    const result = await executeProtocolV1(request([{ name: 'x', kind: 'trig', trig, targ: { vector: 'vm(out)', value: 0.2, fall: 1 } }]));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: `/input/document/analyses/0/measurements/0${suffix}` } } });
  });
});
