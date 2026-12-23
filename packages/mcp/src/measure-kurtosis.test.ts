import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measureResult, measurementListSchema } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';

const trace = (timeS: number[], values: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { out: values }, currentsA: {} }] });
const item = { kind: 'kurtosis', signal: 'v(out)', analysis: 0 };
const scalar = (result: ReturnType<typeof measureResult>['measurements'][number]) => {
  if (!('value' in result)) throw new Error(JSON.stringify(result));
  expect(result.unit).toBe('1');
  return result.value;
};

describe('transient kurtosis', () => {
  it('integrates a ramp with Pearson kurtosis 9/5', () => {
    const actual = scalar(measureResult(trace([0, 1], [0, 1]), [item]).measurements[0]);
    expect(Math.abs(actual - 9 / 5)).toBeLessThan(1e-10);
  });
  it('matches analytic ramp and asymmetric plateau integrals under clipping and affine transforms', () => {
    // Ramp for one second then a one-second plateau: mean=3/4,
    // variance=5/48, fourth central moment=33/1280, kurtosis=297/125.
    const cases: [number[], number[], number, object?][] = [
      [[0, 0.1, 0.7, 1], [0, 0.1, 0.7, 1], 9 / 5],
      [[100, 101], [-7, -11], 9 / 5],
      [[0, 2], [0, 2], 9 / 5, { from: 0.3, to: 1.7 }],
      [[0, 1, 2], [0, 1, 1], 297 / 125],
      [[0, 0.25, 1, 1.9, 2], [1e12, 1e12 - 1, 1e12 - 4, 1e12 - 4, 1e12 - 4], 297 / 125],
    ];
    let maxError = 0;
    for (const [time, values, expected, extra] of cases) {
      const actual = scalar(measureResult(trace(time, values), [{ ...item, ...extra }]).measurements[0]);
      const error = Math.abs(actual - expected);
      console.info('kurtosis analytic', JSON.stringify({ expected, actual, error }));
      maxError = Math.max(maxError, error);
      expect(error).toBeLessThan(1e-10);
    }
    console.info('kurtosis maximum analytic error', maxError);
  });

  it('selects differential voltage, current, and stepped analyses', () => {
    const base = trace([0, 1, 2], [0, 2, 2]);
    const analysis = { ...base.analyses[0], voltagesV: { out: [0, 2, 2], ref: [0, 1, 1] }, currentsA: { v1: [0, 1, 1] } };
    const stepped = { ...base, analyses: [0, 1].map(index => ({ ...analysis, step: { index, parameter: 'r', value: index } })) };
    const result = measureResult(stepped, [{ ...item, step: 1, signal: 'v(out,ref)' }, { ...item, step: 0, signal: 'i(v1)' }, item, { ...item, step: 2 }]).measurements;
    expect(scalar(result[0])).toBeCloseTo(297 / 125, 10);
    expect(scalar(result[1])).toBeCloseTo(297 / 125, 10);
    expect(result[2]).toMatchObject({ error: { code: 'AMBIGUOUS_ANALYSIS' } });
    expect(result[3]).toMatchObject({ error: { code: 'UNKNOWN_STEP' } });
  });

  it('rejects undefined or invalid measurements deterministically', () => {
    const base = trace([0, 1], [0, 1]);
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v1', unit: 'V' as const, values: [0, 1] }, voltagesV: { out: [1, 2] }, currentsA: {} }] };
    for (const [input, spec] of [
      [trace([0, 1], [2, 2]), item], [base, { ...item, from: 0.5, to: 0.5 }],
      [trace([0, 1], [0, NaN]), item], [trace([0, Infinity], [0, 1]), item], [dc, item],
      [base, { ...item, at: 0 }], [base, { ...item, from: NaN }],
      [trace([0, Number.MIN_VALUE, 1], [0, 1, 1]), item],
    ] as const) expect(measureResult(input, [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });

  it('agrees with schema validation and measures a real MCP PWL call', async () => {
    const request = { apiVersion: '1', input: { format: 'spice', source: '* kurtosis\nV1 out 0 PWL(0 0 1m 1 2m 1)\nR1 out 0 1k\n.tran 10u 2m\n.end' } };
    expect(measurementListSchema.items.properties.kind.enum).toContain('kurtosis');
    const validate = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_measure')!.inputSchema);
    expect(validate({ request, measurements: [item] }).valid).toBe(true);
    for (const extra of [{ at: 0 }, { value: 1 }, { edge: 'rising' }, { occurrence: 1 }]) {
      expect(validate({ request, measurements: [{ ...item, ...extra }] }).valid).toBe(false);
      expect(measureResult(trace([0, 1], [0, 1]), [{ ...item, ...extra }]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    }
    const response = await executeTool('spice_measure', { request, measurements: [item] });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const actual = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(actual.unit).toBe('1');
    console.info('kurtosis MCP analytic', JSON.stringify({ expected: 297 / 125, actual: actual.value, error: Math.abs(actual.value - 297 / 125) }));
    expect(Math.abs(actual.value - 297 / 125)).toBeLessThan(1e-10);
  }, 60000);
});
