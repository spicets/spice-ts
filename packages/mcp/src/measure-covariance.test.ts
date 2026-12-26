import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { measureResult, measurementListSchema } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';

const spec = { kind: 'covariance', analysis: 0, signal: 'v(x)', referenceSignal: 'v(y)' };
const trace = (timeS: number[], x: number[], y: number[]) => ({
  status: 'complete' as const,
  analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x, y }, currentsA: { a: x, b: y } }],
});

describe('time-weighted transient covariance', () => {
  it('integrates signed linear covariance and constants exactly', () => {
    const input = trace([0, 1], [0, 1], [0, 1]);
    const results = measureResult(input, [spec, { ...spec, referenceSignal: 'v(0)' }, { ...spec, signal: 'v(0)' }, { ...spec, from: 0.25, to: 0.75 }]).measurements;
    expect(results).toEqual([{ value: 1 / 12, unit: 'V^2' }, { value: 0, unit: 'V^2' }, { value: 0, unit: 'V^2' }, { value: 1 / 48, unit: 'V^2' }]);
    const negative = measureResult(trace([0, 1], [0, 1], [0, -1]), [spec]).measurements[0];
    expect(negative).toEqual({ value: -1 / 12, unit: 'V^2' });
    const scaled = measureResult(trace([0, 1], [0, 1], [3, 5]), [spec]).measurements[0];
    expect(scaled).toEqual({ value: 1 / 6, unit: 'V^2' });
  });

  it('is invariant to knots, offsets, clipping and signal order', () => {
    const times = [0, 0.125, 0.25, 0.625, 1];
    for (const offset of [0, 1e6, -1e6]) {
      const input = trace(times, times.map(t => t + offset), times.map(t => 2 * t + 3 + offset));
      const requests = [spec, { ...spec, signal: 'v(y)', referenceSignal: 'v(x)' }, { ...spec, from: 0.25, to: 0.75 }];
      const results = measureResult(input, requests).measurements;
      for (const [i, expected] of [1 / 6, 1 / 6, 1 / 24].entries()) {
        const r = results[i];
        if (!('value' in r)) throw new Error(JSON.stringify(r));
        expect(Math.abs(r.value - expected)).toBeLessThan(offset ? 1e-9 : 1e-12);
      }
    }
  });

  it('ignores excursions outside the selected window', () => {
    for (const excursion of [1e9, 1e16]) {
      const input = trace([0, 1, 2, 3, 4], [excursion, 0, 0, 1, -excursion], [excursion, 0, 0, 1, -excursion]);
      const result = measureResult(input, [{ ...spec, from: 2, to: 3 }]).measurements[0];
      expect(result).toEqual({ value: 1 / 12, unit: 'V^2' });
    }
  });

  it('preserves small clipped variations on a large offset', () => {
    const input = trace([0, 1], [1e16, 1e16 + 2], [1e16, 1e16 + 2]);
    expect(measureResult(input, [{ ...spec, from: 0.25, to: 0.75 }]).measurements[0])
      .toEqual({ value: 1 / 12, unit: 'V^2' });
  });

  it('supports differential selectors, currents and canonical mixed units', () => {
    const input = trace([0, 1], [0, 1], [0, -1]);
    const results = measureResult(input, [
      { ...spec, signal: 'v(x,y)', referenceSignal: 'v(x)' },
      { ...spec, signal: 'i(a)', referenceSignal: 'i(b)' },
      { ...spec, signal: 'i(a)', referenceSignal: 'v(x)' },
      { ...spec, signal: 'v(x)', referenceSignal: 'i(a)' },
    ]).measurements;
    expect(results).toEqual([{ value: 1 / 6, unit: 'V^2' }, { value: -1 / 12, unit: 'A^2' }, { value: 1 / 12, unit: 'V*A' }, { value: 1 / 12, unit: 'V*A' }]);
  });

  it('selects steps and independently reports invalid requests', () => {
    const input = trace([0, 1], [0, 1], [0, 1]);
    const stepped = { ...input, analyses: [0, 1].map(index => ({ ...input.analyses[0], step: { index, parameter: 'r', value: index } })) };
    expect(measureResult(stepped, [spec, { ...spec, step: 1 }, { ...spec, step: 2 }]).measurements).toMatchObject([
      { error: { code: 'AMBIGUOUS_ANALYSIS' } }, { value: 1 / 12, unit: 'V^2' }, { error: { code: 'UNKNOWN_STEP' } },
    ]);
    const cases = [{ ...spec, signal: 'v(missing)' }, { ...spec, referenceSignal: 'v(missing)' }, { ...spec, referenceSignal: '' }, { ...spec, from: 1, to: 1 }, { ...spec, from: -1 }, { ...spec, from: NaN }, { ...spec, at: 1 }, { ...spec, occurrence: 1 }];
    expect(measureResult(input, cases).measurements).toMatchObject(['UNKNOWN_SIGNAL', 'UNKNOWN_SIGNAL', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'OUT_OF_RANGE', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT'].map(code => ({ error: { code } })));
  });

  it('rejects malformed or nonfinite waveforms and non-transient analyses', () => {
    for (const [input, code] of [
      [trace([0, 0], [0, 1], [0, 1]), 'INVALID_MEASUREMENT'],
      [trace([1, 0], [0, 1], [0, 1]), 'INVALID_MEASUREMENT'],
      [trace([0, NaN], [0, 1], [0, 1]), 'NON_FINITE_RESULT'],
      [trace([0, 1], [0], [0, 1]), 'NON_FINITE_RESULT'],
      [trace([0, 1], [0, 1], [0, Infinity]), 'NON_FINITE_RESULT'],
    ] as const) expect(measureResult(input, [spec]).measurements[0]).toMatchObject({ error: { code } });
    const dc = { type: 'dc' as const, analysisIndex: 0, axis: { name: 'V1', unit: 'V' as const, values: [0, 1] }, voltagesV: { x: [0, 1], y: [0, 1] }, currentsA: {} };
    expect(measureResult({ status: 'complete', analyses: [dc] }, [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });

  it('advertises the contract and executes the public tool on two PWL sources', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    const validator = new AjvJsonSchemaValidator();
    const input = validator.getValidator(tool.inputSchema);
    const output = validator.getValidator(tool.outputSchema!);
    const request = { apiVersion: '1', input: { format: 'spice', source: '* covariance\nV1 x 0 PWL(0 0 1 1)\nV2 y 0 PWL(0 3 1 5)\nR1 x 0 1k\nR2 y 0 1k\n.tran 0.01 1\n.end' } };
    expect(measurementListSchema.items.properties.kind.enum).toContain('covariance');
    expect(input({ request, measurements: [spec] }).valid).toBe(true);
    for (const invalid of [{ ...spec, referenceSignal: undefined }, { ...spec, at: 1 }, { ...spec, occurrence: 1 }]) {
      expect(input({ request, measurements: [invalid] }).valid).toBe(false);
      expect(measureResult(trace([0, 1], [0, 1], [0, 1]), [invalid]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    }
    const response = await executeTool('spice_measure', { request, measurements: [spec] });
    expect(response.isError).not.toBe(true);
    expect(output(response.structuredContent).valid).toBe(true);
    const result = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(result.unit).toBe('V^2');
    expect(result.value).toBeCloseTo(1 / 6, 10);
  });
});
