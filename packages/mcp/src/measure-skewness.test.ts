import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measureResult, measurementListSchema } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';

const trace = (timeS: number[], values: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { out: values }, currentsA: {} }] });
const item = { kind: 'skewness', signal: 'v(out)', analysis: 0 };
const scalar = (result: ReturnType<typeof measureResult>['measurements'][number]) => {
  if (!('value' in result)) throw new Error(JSON.stringify(result));
  expect(result.unit).toBe('1');
  return result.value;
};
const measure = (times: number[], values: number[], extra = {}) => scalar(measureResult(trace(times, values), [{ ...item, ...extra }]).measurements[0]);
// Ramp 0 to 1 in one second, then hold at 1 for one second.
// E[X]=3/4, E[X²]=2/3, E[X³]=5/8; variance=5/48, central third=-1/32.
const expected = (-1 / 32) / (5 / 48) ** 1.5;

describe('transient skewness', () => {
  it('matches analytic symmetric and asymmetric time integrals', () => {
    const cases: [number[], number[], number, object?][] = [
      [[0, 1], [0, 2], 0],
      [[0, 1, 2], [0, 2, 0], 0],
      [[0, 1, 2], [0, 1, 1], expected],
      [[-1, 1, 3], [-1, 1, 1], expected, { from: 0, to: 2 }],
      [[0, 0.125, 0.75, 1, 1.01, 1.9, 2], [0, 0.125, 0.75, 1, 1, 1, 1], expected],
    ];
    let maxError = 0;
    for (const [times, values, oracle, extra] of cases) {
      const actual = measure(times, values, extra);
      const error = Math.abs(actual - oracle);
      expect(error).toBeLessThan(1e-10);
      maxError = Math.max(maxError, error);
      console.info('skewness analytic', JSON.stringify({ expected: oracle, actual, error }));
    }
    console.info('skewness maximum analytic error', maxError);
  });

  it('preserves scaling and offset invariance, and reverses sign for negative scaling', () => {
    for (const scale of [1e-200, 1, 1e200, -1e200]) {
      const result = measure([0, 1, 2], [0, scale, scale]);
      expect(Math.abs(result - Math.sign(scale) * expected)).toBeLessThan(1e-10);
    }
    expect(Math.abs(measure([0, 1, 2], [1e12, 1e12 + 4, 1e12 + 4]) - expected)).toBeLessThan(1e-10);
    expect(Math.abs(measure([-1e308, 0, 1e308], [-1e308, 1e308, 1e308]) - expected)).toBeLessThan(1e-10);
  });

  it('preserves offsets when interpolating clipped boundaries', () => {
    const times = [0, 1, 2]; const values = [0, 3, 4]; const window = { from: 0.1, to: 1.9 };
    expect(Math.abs(measure(times, values, window) - measure(times, values.map(v => v + 1e12), window))).toBeLessThan(1e-10);
  });

  it('retains sustained variation after a short initial outlier', () => {
    const result = measure([0, 2 ** -120, 1, 2], [2 ** 60, 0, 1, 0]);
    expect(Math.abs(result / 1.152921504606847e18 - 1)).toBeLessThan(1e-10);
  });

  it('retains a nonzero ramp whose normalized duration underflows', () => {
    const result = measure([0, 1e-200, 1e200], [0, 1, 1]);
    expect(Math.abs(result / -1.299038105676658e200 - 1)).toBeLessThan(1e-10);
  });

  it('preserves skewness across the normal and subnormal moment boundary', () => {
    // For a 0-to-1 ramp of duration p followed by a hold, the asymptotic
    // skewness is -3√3/(4√p); corrections are negligible at these durations.
    for (const p of [2 * Number.MIN_VALUE, 2 ** -1023, 2 ** -1022, 2 ** -1020, 2 ** -1018]) {
      const oracle = -3 * Math.sqrt(3) / (4 * Math.sqrt(p));
      const result = measure([0, p, 1], [0, 1, 1]);
      expect(Math.abs(result / oracle - 1), `duration ${p}`).toBeLessThan(1e-10);
    }
  });

  it('selects steps without mutating input', () => {
    const base = trace([0, 1, 2], [0, 1, 1]);
    const analysis = base.analyses[0];
    const stepped = { ...base, analyses: [0, 1].map(index => ({ ...analysis, voltagesV: { out: index ? [0, -1, -1] : [0, 1, 1] }, step: { index, parameter: 'r', value: index } })) };
    const before = structuredClone(stepped); const request = Object.freeze({ ...item, step: 1 });
    expect(measureResult(stepped, [item, request, { ...item, step: 2 }]).measurements).toMatchObject([{ error: { code: 'AMBIGUOUS_ANALYSIS' } }, { value: -expected, unit: '1' }, { error: { code: 'UNKNOWN_STEP' } }]);
    expect(stepped).toEqual(before);
    expect(measureResult(stepped, [request])).toEqual(measureResult(stepped, [request]));
  });

  it('returns structured errors for undefined and invalid measurements', () => {
    const base = trace([0, 1], [0, 1]);
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v1', unit: 'V' as const, values: [0, 1] }, voltagesV: { out: [1, 2] }, currentsA: {} }] };
    for (const [input, spec] of [
      [trace([0, 1], [2, 2]), item], [base, { ...item, from: 0.5, to: 0.5 }],
      [trace([0, 1], [0, NaN]), item], [trace([0, Infinity], [0, 1]), item], [dc, item],
      [base, { ...item, at: 0 }], [base, { ...item, from: NaN }],
    ] as const) expect(measureResult(input, [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });

  it('accepts the schema and returns a public spice_measure result', async () => {
    const request = { apiVersion: '1', input: { format: 'spice', source: '* skewness\nV1 out 0 PWL(0 0 1m 1 2m 1)\nR1 out 0 1k\n.tran 10u 2m\n.end' } };
    expect(measurementListSchema.items.properties.kind.enum).toContain('skewness');
    const validate = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_measure')!.inputSchema);
    expect(validate({ request, measurements: [item] }).valid).toBe(true);
    for (const extra of [{ at: 0 }, { value: 1 }, { edge: 'rising' }, { occurrence: 1 }]) expect(validate({ request, measurements: [{ ...item, ...extra }] }).valid).toBe(false);
    const response = await executeTool('spice_measure', { request, measurements: [item] });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const actual = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(actual.unit).toBe('1');
    expect(Math.abs(actual.value - expected)).toBeLessThan(1e-10);
    console.info('skewness public analytic', JSON.stringify({ expected, actual: actual.value, error: Math.abs(actual.value - expected) }));
  }, 60000);
});
