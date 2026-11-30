import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measureResult } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';

const ramp = { status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS: [0, 1, 9, 10], voltagesV: { out: [0, 1, 9, 10] }, currentsA: {} }] };
const item = { kind: 'percentile', analysis: 0, signal: 'v(out)', percentile: 25 };
const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 PWL(0 0 3 0 4 4)\nR1 out 0 1k\n.tran 0.01 4' } };

describe('time-weighted percentile', () => {
  it('integrates nonuniform ramp samples and clipped windows', () => {
    const entries = [item, { ...item, percentile: 50 }, { ...item, from: 2, to: 6 }];
    expect(measureResult(ramp, entries).measurements).toEqual([2.5, 5, 3].map(value => ({ value, unit: 'V' })));
    const sparse = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 10], voltagesV: { out: [0, 10] } }] };
    expect(measureResult(sparse, entries).measurements).toEqual(measureResult(ramp, entries).measurements);
  });

  it('handles point masses, tied levels, negative descending ramps and endpoints', () => {
    const a = ramp.analyses[0];
    const plateau = { ...ramp, analyses: [{ ...a, timeS: [0, 1, 3, 4], voltagesV: { out: [0, 0, 0, 4] } }] };
    expect(measureResult(plateau, [0, 50, 75, 87.5, 100].map(percentile => ({ ...item, percentile }))).measurements).toEqual([0, 0, 0, 2, 4].map(value => ({ value, unit: 'V' })));
    const down = { ...ramp, analyses: [{ ...a, timeS: [0, 1, 2], voltagesV: { out: [2, -2, 2] } }] };
    expect(measureResult(down, [0, 25, 50, 100].map(percentile => ({ ...item, percentile }))).measurements).toEqual([-2, -1, 0, 2].map(value => ({ value, unit: 'V' })));
    const flat = { ...ramp, analyses: [{ ...a, voltagesV: { out: [-3, -3, -3, -3] } }] };
    expect(measureResult(flat, [0, 50, 100].map(percentile => ({ ...item, percentile }))).measurements).toEqual(Array(3).fill({ value: -3, unit: 'V' }));
  });

  it('does not amplify CDF rounding residual at a ramp endpoint', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1, 2, 2.0000000000000004, 4], voltagesV: { out: [0, 49, 0, 512, 512] } }] };
    const result = measureResult(trace, [{ ...item, percentile: 50 }]).measurements[0];
    expect(result).toMatchObject({ unit: 'V' });
    expect('value' in result && result.value).toBeCloseTo(49, 12);
  });

  it('retains a genuine near-target low-density interval', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1, 2, 2.0000000000000004, 4], voltagesV: { out: [0, 78, 0, 147, 147] } }] };
    const result = measureResult(trace, [{ ...item, percentile: 50.00000000000001 }]).measurements[0];
    expect(result).toMatchObject({ unit: 'V' });
    // Exact rational arithmetic on the binary inputs yields 94.08 V.
    expect('value' in result && result.value).toBeCloseTo(94.08, 10);
  });

  it('preserves a small active density when larger ramp densities end', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1, 2, 3], voltagesV: { out: [0, 1e-16, 0, 1] } }] };
    const result = measureResult(trace, [{ ...item, percentile: 90 }]).measurements[0];
    expect(result).toMatchObject({ unit: 'V' });
    expect('value' in result && result.value).toBeCloseTo(0.7, 14);
  });

  it('returns finite interior percentiles when the value range overflows', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1], voltagesV: { out: [-1e308, 1e308] } }] };
    const results = measureResult(trace, [25, 50, 75].map(percentile => ({ ...item, percentile }))).measurements;
    for (const [result, expected] of results.map((result, i) => [result, [-5e307, 0, 5e307][i]] as const)) {
      expect(result).toMatchObject({ unit: 'V' });
      expect('value' in result && Math.abs(result.value - expected) / 1e308).toBeLessThan(1e-15);
    }
  });

  it('keeps wide-range percentiles accurate across short durations', () => {
    for (const duration of [1e-16, 1e-15, 1]) {
      const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, duration], voltagesV: { out: [-1e308, 1e308] } }] };
      const results = measureResult(trace, [0, 25, 50, 75, 100].map(percentile => ({ ...item, percentile }))).measurements;
      for (const [i, expected] of [-1, -0.5, 0, 0.5, 1].entries()) {
        expect(results[i]).toMatchObject({ unit: 'V' });
        const result = results[i];
        expect('value' in result && result.value / 1e308).toBeCloseTo(expected, 14);
      }
    }
  });

  it('keeps large finite-range percentiles accurate over short durations', () => {
    for (const duration of [1e-16, 1e-15]) {
      const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, duration], voltagesV: { out: [-8e307, 8e307] } }] };
      const result = measureResult(trace, [{ ...item, percentile: 50 }]).measurements[0];
      expect(result).toMatchObject({ unit: 'V' });
      expect('value' in result && result.value / 8e307).toBeCloseTo(0, 14);
    }
  });

  it('preserves a tiny point mass when a wide range is normalized', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1e-17, 2e-17, 1e-16], voltagesV: { out: [-1e308, 1e308, 1e-16, 1e-16] } }] };
    expect(measureResult(trace, [{ ...item, percentile: 50 }]).measurements[0]).toEqual({ value: 1e-16, unit: 'V' });
  });

  it('distinguishes point masses that collapse to the same scaled value', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1, 2, 3, 4, 5, 6], voltagesV: { out: [-1e308, 1e308, -1e-16, -1e-16, 1e-16, 1e-16, 1e308] } }] };
    expect(measureResult(trace, [25, 55].map(percentile => ({ ...item, percentile }))).measurements).toEqual([-1e-16, 1e-16].map(value => ({ value, unit: 'V' })));
  });

  it('inverts tiny ramps that collapse during wide-range normalization', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1, 2, 10], voltagesV: { out: [-1e308, 1e308, 1e-16, 2e-16] } }] };
    const result = measureResult(trace, [{ ...item, percentile: 50 }]).measurements[0];
    expect(result).toMatchObject({ unit: 'V' });
    expect('value' in result && result.value / 1e-16).toBeCloseTo(1.5625, 14);
  });

  it('inverts partially normalized subnormal ramps without overflowing their density', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1, 2, 10], voltagesV: { out: [-1e308, 1e308, 1e-15, 2e-15] } }] };
    const result = measureResult(trace, [{ ...item, percentile: 50 }]).measurements[0];
    expect(result).toMatchObject({ unit: 'V' });
    expect('value' in result && result.value / 1e-15).toBeCloseTo(1.5625, 14);
  });

  it('returns finite extrema even when their difference overflows', () => {
    const trace = { ...ramp, analyses: [{ ...ramp.analyses[0], timeS: [0, 1], voltagesV: { out: [-1e308, 1e308] } }] };
    expect(measureResult(trace, [0, 100].map(percentile => ({ ...item, percentile }))).measurements).toEqual([-1e308, 1e308].map(value => ({ value, unit: 'V' })));
  });

  it('selects steps, differential voltage and branch current', () => {
    const a = ramp.analyses[0];
    const stepped = { ...ramp, analyses: [0, 1].map(index => ({ ...a, step: { index, parameter: 'r', value: index }, voltagesV: { out: [0, 1, 9, 10], ref: [0, 0.5, 4.5, 5] }, currentsA: { v1: [0, -1, -9, -10] } })) };
    const results = measureResult(stepped, [item, { ...item, step: 1, signal: 'v(out,ref)' }, { ...item, step: 0, signal: 'i(v1)' }, { ...item, step: 2 }]).measurements;
    expect(results).toMatchObject([{ error: { code: 'AMBIGUOUS_ANALYSIS' } }, { value: 1.25, unit: 'V' }, { value: -7.5, unit: 'A' }, { error: { code: 'UNKNOWN_STEP' } }]);
  });

  it('rejects invalid options, zero-duration windows and non-transient analyses', () => {
    const invalid = [undefined, null, '25', NaN, Infinity, -1, 101].map(percentile => ({ ...item, percentile }));
    const results = measureResult(ramp, [...invalid, { ...item, kind: 'avg' }, { ...item, from: 2, to: 2 }]).measurements;
    expect(results).toMatchObject([...invalid.map(() => ({ error: { code: 'INVALID_MEASUREMENT' } })), { error: { code: 'INVALID_MEASUREMENT' } }, { error: { code: 'OUT_OF_RANGE' } }]);
    const op = { status: 'complete' as const, analyses: [{ type: 'op' as const, analysisIndex: 0, voltagesV: { out: 1 }, currentsA: {} }] };
    expect(measureResult(op, [item]).measurements).toMatchObject([{ error: { code: 'INVALID_MEASUREMENT' } }]);
    const bad = { ...ramp, analyses: [{ ...ramp.analyses[0], voltagesV: { out: [0, NaN, 9, 10] } }] };
    expect(measureResult(bad, [item]).measurements).toMatchObject([{ error: { code: 'NON_FINITE_RESULT' } }]);
  });

  it('advertises conditional input and validates actual output through the MCP call', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
    const payload = (measurement: unknown) => ({ request, measurements: [measurement] });
    expect(validate(payload(item)).valid).toBe(true);
    for (const bad of [{ ...item, percentile: -1 }, { ...item, percentile: 101 }, { ...item, percentile: '25' }, { kind: 'percentile', analysis: 0, signal: 'v(out)' }, { ...item, kind: 'avg' }]) expect(validate(payload(bad)).valid).toBe(false);
    const response = await executeTool('spice_measure', { request, measurements: [{ ...item, percentile: 87.5 }, { kind: 'avg', analysis: 0, signal: 'v(out)' }] });
    expect(response.isError).not.toBe(true);
    const output = response.structuredContent as { measurements: { value: number; unit: string }[] };
    expect(new AjvJsonSchemaValidator().getValidator(tool.outputSchema!)(output).valid).toBe(true);
    // 3 s at zero, followed by a 1 s ramp to 4 V. CDF(2 V) = 3.5 / 4 = 87.5%.
    expect(output.measurements[0].unit).toBe('V');
    expect(Math.abs(output.measurements[0].value - 2)).toBeLessThan(1e-10);
    expect(output.measurements[1].unit).toBe('V');
    expect(Math.abs(output.measurements[1].value - 0.5)).toBeLessThan(1e-12);
  });
});
