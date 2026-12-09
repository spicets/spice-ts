import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measurementListSchema, measureResult } from './measure.js';
import { executeTool } from './server.js';

const result = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'V1', unit: 'V' as const, values: [0, 1, 2] }, voltagesV: { out: [0, 1, 2] }, currentsA: {} }] };
const crossing = { signal: 'v(out)', threshold: 1 };
const base = { analysis: 0, signal: 'v(out)' };
const minimal: Record<string, Record<string, unknown>> = Object.fromEntries([
  'min', 'max', 'avg', 'rms', 'crestFactor', 'skewness', 'totalVariation', 'pp', 'integ', 'absInteg', 'timeCentroid',
].map(kind => [kind, { ...base, kind }]));
for (const kind of ['rmsError', 'meanAbsoluteError', 'relativeRmsError', 'maxAbsoluteError']) minimal[kind] = { ...base, kind, referenceSignal: 'v(out)' };
for (const kind of ['at', 'slope']) minimal[kind] = { ...base, kind, at: 1 };
for (const kind of ['cross', 'when', 'crossingCount', 'duty']) minimal[kind] = { ...base, kind, value: 1 };
for (const kind of ['timeInBand', 'longestTimeInBand']) minimal[kind] = { ...base, kind, lower: 0, upper: 1 };
for (const kind of ['pulseWidth', 'period', 'frequency']) minimal[kind] = { ...base, kind, value: 1, edge: 'rising' };
minimal.delay = { kind: 'delay', analysis: 0, trigger: crossing, target: crossing };
const optional: Record<string, string[]> = {
  cross: ['edge', 'occurrence'], when: ['edge', 'occurrence'], crossingCount: ['edge'],
  pulseWidth: ['occurrence'], period: ['occurrence'], frequency: ['occurrence'],
};
const options: Record<string, unknown> = { signal: 'v(out)', at: 1, value: 1, lower: 0, upper: 1, edge: 'rising', occurrence: 1, trigger: crossing, target: crossing, referenceSignal: 'v(out)' };
const validate = new AjvJsonSchemaValidator().getValidator({ type: 'object', properties: { measurements: measurementListSchema }, required: ['measurements'] });
const schemaAccepts = (item: unknown) => validate({ measurements: [item] }).valid;
const runtimeAccepts = (item: unknown) => {
  const measured = measureResult({ status: 'complete', analyses: [] }, [item]).measurements[0];
  return 'error' in measured && measured.error.code === 'UNKNOWN_ANALYSIS';
};

describe('measurement option validation', () => {
  it('rejects scalar measurement of distortion harmonics', () => {
    const disto = { status: 'complete' as const, analyses: [{ type: 'disto' as const, analysisIndex: 0, frequencyHz: [1000], harmonics: { 2: { voltagesV: { out: [{ real: 1, imaginary: 0 }] }, currentsA: {} }, 3: { voltagesV: {}, currentsA: {} } } }] };
    expect(measureResult(disto, [{ analysis: 0, signal: 'v(out)', kind: 'max' }]).measurements[0]).toMatchObject({ error: { code: 'UNKNOWN_SIGNAL' } });
  });
  it('covers every advertised kind', () => {
    expect(Object.keys(minimal).sort()).toEqual([...measurementListSchema.items.properties.kind.enum].sort());
  });
  it.each([
    { kind: 'min', at: 1 }, { kind: 'min', value: 1 }, { kind: 'min', edge: 'rising' },
    { kind: 'at', at: 1, value: 1 }, { kind: 'at', at: 1, edge: 'rising' },
  ])('rejects ignored options in $kind', spec => {
    expect(measureResult(result, [{ analysis: 0, signal: 'v(out)', ...spec }]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });

  it.each(Object.entries(minimal))('aligns the schema and runtime for %s fields', (kind, item) => {
    expect(schemaAccepts(item)).toBe(true);
    expect(runtimeAccepts(item)).toBe(true);
    expect(schemaAccepts({ ...item, from: 0, to: 2, step: 0 })).toBe(true);
    expect(runtimeAccepts({ ...item, from: 0, to: 2, step: 0 })).toBe(true);
    for (const [field, value] of Object.entries(options)) {
      if (field in item) continue;
      const request = { ...item, [field]: value };
      const allowed = optional[kind]?.includes(field) ?? false;
      expect(schemaAccepts(request), `${kind}.${field} schema`).toBe(allowed);
      expect(runtimeAccepts(request), `${kind}.${field} runtime`).toBe(allowed);
    }
    for (const field of Object.keys(item)) {
      const request = { ...item };
      delete request[field];
      expect(schemaAccepts(request), `${kind} missing ${field}`).toBe(false);
      expect(runtimeAccepts(request), `${kind} missing ${field}`).toBe(false);
    }
    expect(schemaAccepts({ ...item, extra: 1 })).toBe(false);
    expect(runtimeAccepts({ ...item, extra: 1 })).toBe(false);
  });

  it('retains nested crossing defaults and rejects unknown nested fields', () => {
    const item = { ...minimal.delay, trigger: { ...crossing, edge: 'either', occurrence: 2 } };
    expect(schemaAccepts(item)).toBe(true);
    expect(runtimeAccepts(item)).toBe(true);
    const invalid = { ...item, target: { ...crossing, extra: 1 } };
    expect(schemaAccepts(invalid)).toBe(false);
    expect(runtimeAccepts(invalid)).toBe(false);
    expect(validate({ measurements: Array(128).fill(minimal.min) }).valid).toBe(true);
    expect(validate({ measurements: Array(129).fill(minimal.min) }).valid).toBe(false);
  });

  it('isolates malformed requests from a valid RC measurement on the MCP path', async () => {
    const source = '* RC\nV1 in 0 DC 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n.ac dec 10 1 1k\n.end\n';
    const request = { apiVersion: '1', input: { format: 'spice', source } };
    const valid = { kind: 'max', signal: 'mag(v(out))', analysis: 0 };
    const response = await executeTool('spice_measure', { request, measurements: [{ ...valid, value: 2 }, valid, { ...valid, analysis: 9 }, { ...valid, step: 9 }] });
    expect(response.isError).not.toBe(true);
    const output = response.structuredContent as { measurements: unknown[] };
    expect(output.measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    expect(output.measurements[1]).toEqual({ value: 0.999980261375633, unit: 'V' });
    expect(output.measurements[2]).toMatchObject({ error: { code: 'UNKNOWN_ANALYSIS' } });
    expect(output.measurements[3]).toMatchObject({ error: { code: 'UNKNOWN_STEP' } });
  });

  it('preserves the valid RC scalar', async () => {
    const source = '* RC\nV1 in 0 DC 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n.ac dec 10 1 1k\n.end\n';
    const response = await executeTool('spice_measure', {
      request: { apiVersion: '1', input: { format: 'spice', source } },
      measurements: [{ kind: 'max', signal: 'mag(v(out))', analysis: 0 }],
    });
    expect(response.structuredContent).toEqual({ measurements: [{ value: 0.999980261375633, unit: 'V' }] });
  });
});
