// Self-authored test circuit, MIT licensed.
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { executeProtocolV1, simulate } from '../index.js';
import { protocolSchemasV1 } from './wire/index.js';

const source = `RL saved vectors
V1 in 0 PWL(0 0 1m 1 2m 0)
R1 in n 1k
L1 n 0 100m
.save @r1[i] @l1[i] @r1[foo] @missing[i]
.dc V1 0 2 1
.tran 100u 2m
.end`;
const request = (deck: string) => ({ apiVersion: '1' as const, input: { format: 'spice' as const, source: deck } });

const ajv = new Ajv2020({ allErrors: true, strict: true });
for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);

describe('saved device vectors in protocol results', () => {
  it('preserves sorted, point-aligned DC and transient series through the public envelope', async () => {
    const reference = await simulate(source);
    const result = await executeProtocolV1(request(source));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.data.analyses.map(a => a.type)).toEqual(['dc', 'tran']);
    for (const [index, core] of [reference.dcSweep!, reference.transient!].entries()) {
      const analysis = result.data.analyses[index]!;
      if (analysis.type !== 'dc' && analysis.type !== 'tran') throw new Error('unexpected analysis');
      const vectors = analysis.deviceVectors;
      expect(Object.keys(vectors ?? {})).toEqual(['@l1[i]', '@r1[i]']);
      const length = analysis.type === 'dc' ? analysis.axis.values.length : analysis.timeS.length;
      for (const name of ['@l1[i]', '@r1[i]']) {
        const actual = vectors![name]!;
        const expected = Array.from(core.deviceVectors.get(name)!);
        expect(actual).toHaveLength(length);
        expect(actual.every(Number.isFinite)).toBe(true);
        expect(actual).toEqual(expected);
        const errors = actual.map((value, i) => value - expected[i]!);
        console.info(`${analysis.type} ${name}: length=${length} first=${actual[0]} last=${actual.at(-1)} maxError=${Math.max(...errors.map(Math.abs))} rmsError=${Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length)} matched=${errors.length}`);
      }
      for (const [name, values] of Object.entries(analysis.voltagesV)) expect(values).toEqual(Array.from(core.voltage(name)));
      for (const [name, values] of Object.entries(analysis.currentsA)) expect(values).toEqual(Array.from(core.current(name)));
    }
    const roundTrip = JSON.parse(JSON.stringify(result.data));
    expect(ajv.validate('https://spice-ts.dev/schemas/v1/simulation-result.schema.json', roundTrip), ajv.errorsText()).toBe(true);
  });

  it('omits empty vectors and leaves ordinary arrays unchanged', async () => {
    const saved = await executeProtocolV1(request(source));
    const plain = await executeProtocolV1(request(source.replace('.save @r1[i] @l1[i] @r1[foo] @missing[i]\n', '')));
    expect(saved.ok && plain.ok).toBe(true);
    if (!saved.ok || !plain.ok) throw new Error('simulation failed');
    for (const [index, analysis] of plain.data.analyses.entries()) {
      expect(analysis).not.toHaveProperty('deviceVectors');
      const withSave = saved.data.analyses[index]!;
      expect(withSave).toMatchObject(analysis);
    }
  });

  it('counts saved vectors toward the serialized byte limit', async () => {
    const result = await executeProtocolV1(request(source));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const without = structuredClone(result.data);
    for (const analysis of without.analyses) {
      if (analysis.type === 'dc' || analysis.type === 'tran') delete analysis.deviceVectors;
    }
    const limit = new TextEncoder().encode(JSON.stringify(without)).length;
    const actualBytes = new TextEncoder().encode(JSON.stringify(result.data)).length;
    expect(actualBytes).toBeGreaterThan(limit);
    const limited = await executeProtocolV1({ ...request(source), options: { limits: { maxSerializedResultBytes: limit } } });
    expect(limited).toMatchObject({ ok: false, error: { code: 'RESOURCE_LIMIT', phase: 'serialize', details: { limit: 'maxSerializedResultBytes' } } });
    console.info(`serialization without vectors=${limit} bytes, with vectors=${actualBytes} bytes`);
  });
});
