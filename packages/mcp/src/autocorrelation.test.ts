import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measureResult } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';

const spec = { kind: 'autocorrelation', analysis: 0, signal: 'v(x)', lag: 0 };
const trace = (timeS: number[], x: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x }, currentsA: {} }] });
const value = (result: ReturnType<typeof trace>, options: object = {}) => {
  const measured = measureResult(result, [{ ...spec, ...options }]).measurements[0];
  expect(measured).toHaveProperty('unit', '1');
  if ('error' in measured) throw new Error(measured.error.message);
  expect(Number.isFinite(measured.value)).toBe(true);
  expect(Math.abs(measured.value)).toBeLessThanOrEqual(1);
  return measured.value;
};

describe('transient autocorrelation', () => {
  it('measures a ramp through spice_measure and advertises the required lag', async () => {
    const request = { apiVersion: '1', input: { format: 'spice', source: '* ramp\nV1 x 0 PWL(0 0 1 1)\nR1 x 0 1k\n.tran 0.01 1\n.end' } };
    const schema = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_measure')!.inputSchema);
    expect(schema({ request, measurements: [spec] }).valid).toBe(true);
    expect(schema({ request, measurements: [{ kind: spec.kind, analysis: 0, signal: spec.signal }] }).valid).toBe(false);
    expect(schema({ request, measurements: [{ ...spec, lag: -1 }] }).valid).toBe(false);
    expect(schema({ request, measurements: [{ ...spec, at: 1 }] }).valid).toBe(false);
    const response = await executeTool('spice_measure', { request, measurements: [spec] });
    const measured = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(measured.unit).toBe('1');
    expect(measured.value).toBeCloseTo(1, 12);
  });
  it('correlates affine and periodic triangular traces on nonuniform knots', () => {
    const t = [0, 0.3, 0.9, 1, 1.4, 2, 2.8, 3, 3.4, 4, 4.7, 5];
    expect(value(trace(t, t.map(x => 2 * x + 7)), { lag: 0.7, from: 0.2, to: 4.6 })).toBeCloseTo(1, 12);
    const triangle = (x: number) => 1 - Math.abs((x % 2) - 1);
    expect(value(trace(t, t.map(triangle)), { lag: 1, to: 5 })).toBeCloseTo(-1, 12);
  });
  it('matches exact rational integration on a shifted, nontrivial piecewise trace', () => {
    // Each overlap mean is 7/12, each variance is 11/144, covariance is -1/48.
    expect(value(trace([0, 1, 2], [0, 1, 0]), { lag: 0.5 })).toBeCloseTo(-3 / 11, 12);
  });
  it('reuses differential, current, clipping and step selectors', () => {
    const a = { type: 'tran' as const, analysisIndex: 0, timeS: [0, 1, 2], voltagesV: { x: [0, 2, 4], y: [0, 1, 2] }, currentsA: { src: [0, -1, -2] } };
    const result = { status: 'complete' as const, analyses: [0, 1].map(index => ({ ...a, step: { index, parameter: 'r', value: index } })) };
    const measurements = measureResult(result, [{ ...spec, signal: 'v(x,y)', step: 1, lag: 0.4, from: 0.2, to: 1.8 }, { ...spec, signal: 'i(src)', step: 0 }, { ...spec, step: 3 }, spec]).measurements;
    expect(measurements[0]).toMatchObject({ unit: '1' });
    expect(measurements[1]).toMatchObject({ unit: '1' });
    if ('value' in measurements[0]) expect(measurements[0].value).toBeCloseTo(1, 12);
    if ('value' in measurements[1]) expect(measurements[1].value).toBeCloseTo(1, 12);
    expect(measurements[2]).toMatchObject({ error: { code: 'UNKNOWN_STEP' } });
    expect(measurements[3]).toMatchObject({ error: { code: 'AMBIGUOUS_ANALYSIS' } });
  });
  it('returns structured errors for bad lag, zero variance and unknown signal', () => {
    const invalid = [-1, 2, 3, Infinity, NaN].map(lag => ({ ...spec, lag }));
    invalid.push({ ...spec, lag: 1, from: 1, to: 1 } as typeof spec);
    expect(measureResult(trace([0, 1, 2], [0, 1, 0]), invalid).measurements).toMatchObject(invalid.map(() => ({ error: { code: 'INVALID_MEASUREMENT' } })));
    expect(measureResult(trace([0, 1, 2], [2, 2, 2]), [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    expect(measureResult(trace([0, 1, 2, 3], [0, 0, 0, 1]), [{ ...spec, lag: 1 }]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    expect(measureResult(trace([0, 1], [0, 1]), [{ ...spec, signal: 'v(nope)' }]).measurements[0]).toMatchObject({ error: { code: 'UNKNOWN_SIGNAL' } });
  });
  it('rejects DC and AC analyses', () => {
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v', unit: 'V' as const, values: [0, 1] }, voltagesV: { x: [0, 1] }, currentsA: {} }] };
    const ac = { status: 'complete' as const, analyses: [{ type: 'ac' as const, analysisIndex: 0, frequencyHz: [1, 2], voltagePhasors: {}, currentPhasors: {} }] };
    for (const result of [dc, ac]) expect(measureResult(result, [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });
});
