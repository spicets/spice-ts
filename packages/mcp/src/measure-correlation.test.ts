import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measureResult, measurementListSchema } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';

const spec = { kind: 'correlation', analysis: 0, signal: 'v(x)', referenceSignal: 'v(y)' };
const trace = (timeS: number[], x: number[], y: number[]) => ({
  status: 'complete' as const,
  analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x, y }, currentsA: { a: x } }],
});
const value = (input: ReturnType<typeof trace>, request: unknown = spec) => {
  const result = measureResult(input, [request]).measurements[0];
  if ('error' in result) throw new Error(JSON.stringify(result));
  expect(result.unit).toBe('1');
  return result.value;
};

describe('time-weighted transient Pearson correlation', () => {
  it('returns signed affine tracking, invariant to large offsets and scale', () => {
    for (const offset of [0, 1e16]) {
      const input = trace([0, 1, 2], [offset, offset + 2, offset + 4], [offset + 8, offset + 4, offset]);
      expect(value(input, { ...spec, referenceSignal: 'i(a)' })).toBeCloseTo(1, 12);
      expect(value(input)).toBeCloseTo(-1, 12);
      expect(value(input, { ...spec, from: 0.25, to: 0.75, referenceSignal: 'i(a)' })).toBeCloseTo(1, 12);
    }
    expect(value(trace([0, 1], [0, 1e-200], [3e-200, 5e-200]))).toBeCloseTo(1, 12);
  });

  it('correlates finite signals whose differences overflow', () => {
    const input = trace([0, 1], [-1e308, 1e308], [-1e308, 1e308]);
    expect(value(input)).toBeCloseTo(1, 12);
    expect(value(input, { ...spec, from: 0.25, to: 0.75 })).toBeCloseTo(1, 12);
    expect(value(trace([0, 1], [-1e308, 1e308], [1e308, -1e308]))).toBeCloseTo(-1, 12);
    expect(value(trace([0, 1], [-1e308, 1e308], [1e308, 1e308 + 2e292]))).toBeCloseTo(1, 12);
    expect(value(trace([0, 1, 2], [1e308, 1e308 + 2e292, 1e308 + 4e292], [0, 1, 2]))).toBeCloseTo(1, 12);
  });

  it('ignores excluded extremes when scaling a subnormal window', () => {
    const times = [0, 1, 2, 3, 4];
    const selected = [0, Number.MIN_VALUE, 2 * Number.MIN_VALUE];
    const reference = [0, 0, 0, 1, 2];
    const request = { ...spec, from: 2, to: 4 };
    for (const prefix of [[-1e308, 1e308], [0, 0]]) {
      const input = trace(times, [...prefix, ...selected], reference);
      expect(value(input, request)).toBeCloseTo(1, 12);
      expect(value(input, { ...request, signal: 'v(y)', referenceSignal: 'v(x)' })).toBeCloseTo(1, 12);
    }
  });

  it('integrates a non-affine waveform in physical time, including clipped interpolated endpoints', () => {
    // x=t, y=max(0,t-1) on [0,2]: covariance=1/6, variances=1/3 and 5/48.
    const expected = 2 / Math.sqrt(5);
    const coarse = trace([0, 1, 2], [0, 1, 2], [0, 0, 1]);
    const times = [0, 0.125, 0.75, 1, 1.125, 1.75, 2];
    const refined = trace(times, times, times.map(t => Math.max(0, t - 1)));
    for (const input of [coarse, refined]) {
      expect(value(input)).toBeCloseTo(expected, 12);
      expect(value(input, { ...spec, from: 0.5, to: 1.5 })).toBeCloseTo(expected, 12);
      expect(value(input, { ...spec, signal: 'v(x,y)', referenceSignal: 'v(x)' })).toBeCloseTo(expected, 12);
    }
  });

  it('selects steps and rejects ambiguous, invalid, nonfinite and zero-variance inputs', () => {
    const input = trace([0, 1], [0, 1], [0, 1]);
    const stepped = { ...input, analyses: [0, 1].map(index => ({ ...input.analyses[0], step: { index, parameter: 'r', value: index } })) };
    expect(measureResult(stepped, [spec, { ...spec, step: 1 }, { ...spec, step: 2 }]).measurements).toMatchObject([
      { error: { code: 'AMBIGUOUS_ANALYSIS' } }, { value: 1, unit: '1' }, { error: { code: 'UNKNOWN_STEP' } },
    ]);
    for (const [data, request, code] of [
      [trace([0, 1], [1, 1], [0, 1]), spec, 'INVALID_MEASUREMENT'],
      [trace([0, 1], [0, 1], [1, 1]), spec, 'INVALID_MEASUREMENT'],
      [trace([0, 1], [0, Infinity], [0, 1]), spec, 'NON_FINITE_RESULT'],
      [trace([0, 1], [0, 1], [0, NaN]), spec, 'NON_FINITE_RESULT'],
      [trace([0, 0], [0, 1], [0, 1]), spec, 'INVALID_MEASUREMENT'],
      [input, { ...spec, from: 1, to: 1 }, 'INVALID_MEASUREMENT'],
      [input, { ...spec, signal: 'v(missing)' }, 'UNKNOWN_SIGNAL'],
      [input, { ...spec, referenceSignal: 'v(missing)' }, 'UNKNOWN_SIGNAL'],
    ] as const) expect(measureResult(data, [request]).measurements[0]).toMatchObject({ error: { code } });
    const dc = { type: 'dc' as const, analysisIndex: 0, axis: { name: 'V1', unit: 'V' as const, values: [0, 1] }, voltagesV: { x: [0, 1], y: [0, 1] }, currentsA: {} };
    expect(measureResult({ status: 'complete', analyses: [dc] }, [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });

  it('publishes the schema and executes the public MCP tool', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    const validator = new AjvJsonSchemaValidator();
    const input = validator.getValidator(tool.inputSchema);
    const output = validator.getValidator(tool.outputSchema!);
    const request = { apiVersion: '1', input: { format: 'spice', source: '* correlation\nV1 x 0 PWL(0 0 1 1)\nV2 y 0 PWL(0 3 1 5)\nR1 x 0 1k\nR2 y 0 1k\n.tran 0.01 1\n.end' } };
    expect(measurementListSchema.items.properties.kind.enum).toContain('correlation');
    expect(input({ request, measurements: [spec] }).valid).toBe(true);
    for (const invalid of [{ ...spec, referenceSignal: undefined }, { ...spec, signal: undefined }, { ...spec, lag: 0 }, { ...spec, at: 1 }]) {
      expect(input({ request, measurements: [invalid] }).valid).toBe(false);
      expect(measureResult(trace([0, 1], [0, 1], [0, 1]), [invalid]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    }
    const response = await executeTool('spice_measure', { request, measurements: [spec] });
    expect(response.isError).not.toBe(true);
    expect(output(response.structuredContent).valid).toBe(true);
    const result = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(result.unit).toBe('1');
    expect(result.value).toBeCloseTo(1, 10);
  });
});
