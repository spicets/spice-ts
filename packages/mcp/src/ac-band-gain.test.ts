import { describe, expect, it } from 'vitest';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { acMetrics, acMetricsArgs } from './ac-metrics.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

function sweep(frequencyHz: number[], magnitudes: number[]): SimulationResultV1 {
  return { status: 'complete', analyses: [{ type: 'ac', analysisIndex: 0, frequencyHz, currentPhasors: {}, voltagePhasors: {
    out: magnitudes.map(magnitude => ({ magnitude, phaseDegrees: 0 })),
  } }] };
}

describe('AC band power gain', () => {
  it('integrates a flat gain of two across clipped boundaries', () => {
    const result = acMetrics(sweep([1, 3, 10], [2, 2, 2]), { output: 'out', gainBandHz: [2, 8] });
    expect(result.bandGain).toEqual({ integralGainSquaredHz: 24, meanGainSquared: 4, rmsGain: 2 });
  });

  it('integrates a power ramp on irregular knots in linear Hz', () => {
    // P(f)=f, integral from 2 to 8 is (8²-2²)/2 = 30.
    const band = acMetrics(sweep([1, 3, 10], [1, Math.sqrt(3), Math.sqrt(10)]), { output: 'out', gainBandHz: [2, 8] }).bandGain!;
    expect(band.integralGainSquaredHz).toBeCloseTo(30, 12);
    expect(band.meanGainSquared).toBeCloseTo(5, 12);
    expect(band.rmsGain).toBeCloseTo(Math.sqrt(5), 12);
    // Piecewise P=[1,9,4], clipped to [2,8]: 7 + 5*(9 + 38/7)/2.
    const irregular = acMetrics(sweep([1, 3, 10], [1, 3, 2]), { output: 'out', gainBandHz: [2, 8] }).bandGain!;
    expect(irregular.integralGainSquaredHz).toBeCloseTo(7 + 5 * (9 + 38 / 7) / 2, 12);
  });

  it('ignores phase variation and supports differential output-to-input ratios', () => {
    const result = sweep([1, 3, 10], [3, 3, 3]);
    const trace = result.analyses[0];
    if (trace.type !== 'ac') throw new Error('expected AC');
    trace.voltagePhasors.out.forEach((p, i) => { p.phaseDegrees = i * 80; });
    trace.voltagePhasors.minus = trace.voltagePhasors.out.map(p => ({ magnitude: 1, phaseDegrees: p.phaseDegrees }));
    trace.voltagePhasors.input = trace.voltagePhasors.out.map(p => ({ magnitude: 2, phaseDegrees: p.phaseDegrees + 45 }));
    const band = acMetrics(result, { output: 'v(out,minus)', input: 'input', gainBandHz: [2, 8] }).bandGain!;
    expect(band.integralGainSquaredHz).toBeCloseTo(6, 12);
    expect(band.meanGainSquared).toBeCloseTo(1, 12);
    expect(band.rmsGain).toBeCloseTo(1, 12);
  });

  it('rejects invalid bands, traces, phasors and nonrepresentable results', () => {
    for (const band of [null, [], [1], [1, 2, 3], [2, 1], [1, 1], [0, 1], [-1, 1], [1, Infinity], [NaN, 2], ['1', 2]]) {
      expect(() => acMetricsArgs({ output: 'out', gainBandHz: band })).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST', details: { reason: 'INVALID_GAIN_BAND' } }));
    }
    const sample = sweep([1, 2, 10], [1, 1, 1]);
    for (const band of [[0.5, 2], [2, 11]] as [number, number][]) {
      expect(() => acMetrics(sample, { output: 'out', gainBandHz: band })).toThrowError(expect.objectContaining({ details: { reason: 'GAIN_BAND_OUT_OF_RANGE' } }));
    }
    const trace = sample.analyses[0];
    if (trace.type !== 'ac') throw new Error('expected AC');
    trace.voltagePhasors.input = [0, 1, 1].map(magnitude => ({ magnitude, phaseDegrees: 0 }));
    expect(() => acMetrics(sample, { output: 'out', input: 'input', gainBandHz: [1, 2] })).toThrowError(expect.objectContaining({ details: { reason: 'UNDEFINED_TRANSFER' } }));
    expect(() => acMetrics({ ...sample, analyses: [trace, trace] }, { output: 'out', gainBandHz: [1, 2] })).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(() => acMetrics(sweep([1, 2], [NaN, 1]), { output: 'out', gainBandHz: [1, 2] })).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    for (const value of [1e200, 1e-200]) expect(() => acMetrics(sweep([1, 2], [value, value]), { output: 'out', gainBandHz: [1, 2] })).toThrowError(expect.objectContaining({ details: { reason: 'NON_FINITE_BAND_GAIN' } }));
    expect(acMetrics(sweep([1, 2], [0, 0]), { output: 'out', gainBandHz: [1, 2] }).bandGain).toEqual({ integralGainSquaredHz: 0, meanGainSquared: 0, rmsGain: 0 });
    expect(acMetrics(sweep([1, 2], [1e-100, 1e-100]), { output: 'out', gainBandHz: [1, 2] }).bandGain!.meanGainSquared).toBeGreaterThan(0);
    const tiny = Math.sqrt(Number.MIN_VALUE);
    expect(acMetrics(sweep([1, 2], [tiny, tiny]), { output: 'out', gainBandHz: [1, 2] }).bandGain!.integralGainSquaredHz).toBe(Number.MIN_VALUE);
  });

  it('discovers schemas and executes a real divider while preserving legacy queries', async () => {
    const source = '* divider\nV1 in 0 AC 2\nR1 in out 1k\nR2 out 0 1k\n.ac lin 11 1 11\n.end';
    const request = { apiVersion: '1', input: { format: 'spice', source } };
    const args = { request, output: 'out', input: 'in', frequenciesHz: [2, 8], includeBandpass: true, groupDelayAtHz: 3 };
    const legacy = await executeTool('spice_ac_metrics', args);
    const response = await executeTool('spice_ac_metrics', { ...args, gainBandHz: [2, 8] });
    expect(response.isError).not.toBe(true);
    const { bandGain, ...rest } = response.structuredContent as { bandGain: { integralGainSquaredHz: number; meanGainSquared: number; rmsGain: number } };
    expect(rest).toEqual(legacy.structuredContent);
    expect(Math.abs(bandGain.integralGainSquaredHz - 1.5)).toBeLessThan(1e-9 + 1e-6 * 1.5);
    expect(Math.abs(bandGain.meanGainSquared - 0.25)).toBeLessThan(1e-9 + 1e-6 * 0.25);
    expect(Math.abs(bandGain.rmsGain - 0.5)).toBeLessThan(1e-9 + 1e-6 * 0.5);
    const tool = MCP_TOOLS.find(t => t.name === 'spice_ac_metrics')!;
    const validator = new AjvJsonSchemaValidator();
    const input = validator.getValidator(tool.inputSchema); const output = validator.getValidator(tool.outputSchema!);
    expect(input({ ...args, gainBandHz: [2, 8] }).valid).toBe(true);
    expect(input({ ...args, gainBandHz: [2] }).valid).toBe(false);
    expect(output(response.structuredContent).valid).toBe(true);
    expect(output({ ...rest, bandGain: { ...bandGain, rmsGain: 'bad' } }).valid).toBe(false);
    const bad = await executeTool('spice_ac_metrics', { ...args, gainBandHz: [8, 2] });
    expect(bad).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
});
