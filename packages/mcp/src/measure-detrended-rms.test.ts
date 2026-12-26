import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { measureResult } from './measure.js';
import { detrendedRms } from './detrended-rms.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { createMcpServer } from './index.js';

// Self-authored PWL deck and analytic traces, MIT licensed with this repository.
const source = '* detrended triangle\nV1 out 0 PWL(0 0 1 1 2 0)\nR1 out 0 1k\n.tran 0.01 2\n.end';
const request = { apiVersion: '1', input: { format: 'spice', source } };
const item = { kind: 'detrendedRms', analysis: 0, signal: 'v(out)' };
const trace = (timeS: number[], values: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { out: values }, currentsA: { v1: values } }] });
// Analytic residual of a unit triangle after fitting an affine function.
const triangleRms = (peak: number, end: number, from: number, to: number) =>
  Math.sqrt(end ** 2 * (peak - from) ** 3 * (to - peak) ** 3 / (3 * (to - from) ** 4 * peak ** 2 * (end - peak) ** 2));
const scalar = (x: number[], y: number[], extra = {}) => {
  const result = measureResult(trace(x, y), [{ ...item, ...extra }]).measurements[0];
  if (!('value' in result)) throw new Error(JSON.stringify(result));
  return result.value;
};

describe('detrended RMS', () => {
  it('integrates the residual of an affine fit over time', () => {
    expect(Math.abs(scalar([0, 10], [0, 10]))).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(scalar([0, 1, 2], [0, 1, 0]) - Math.sqrt(1 / 12))).toBeLessThanOrEqual(1e-12);
  });
  it('is invariant to linear drift and redundant nonuniform knots, including clipped windows', () => {
    const expected = Math.sqrt(1 / 12);
    const cases: [number[], number[], object][] = [
      [[0, 0.25, 1, 1.5, 2], [0, 0.25, 1, 0.5, 0], {}],
      [[0, 1, 2], [4, 8, 10], {}],
      [[0, 1, 2], [0, 1, 0], { from: 0.5, to: 1.5 }],
      [[0, 1, 2], [1e15, 1e15 + 1, 1e15], {}],
      [[0, 1, 3], [0, 1, 0], {}],
      [[0, 1, 2], [0, 1e12 + 1, 2e12], {}],
    ];
    // On [0,3] the asymmetric triangle's fitted mean is 1/2, slope is
    // -1/9, and the integral of the squared residual divided by 3 is 2/27.
    const expectedValues = [expected, expected, Math.sqrt(1 / 48), expected, Math.sqrt(2 / 27), expected];
    const errors = cases.map(([x, y, extra], i) => Math.abs(scalar(x, y, extra) - expectedValues[i]));
    expect(Math.max(...errors)).toBeLessThanOrEqual(1e-12);
    expect(scalar([0, 1, 2, 3, 4], [0, 1, 0, 1, 0])).toBeCloseTo(expected, 12);
    expect(scalar([0, 1, 2], [42, 42, 42])).toBe(0);
    console.info('analytic detrended RMS receipt', JSON.stringify({ cases: errors.length, maxAbsoluteError: Math.max(...errors), expectedTriangle: expected }));
  });
  it('does not invent ripple when clipping a large affine drift', () => {
    for (const to of [1.9, 1.7]) {
      expect(scalar([0, 1, 2], [0, 1e12, 2e12], { from: 0.1, to })).toBe(0);
      const expected = Math.sqrt(4 * 0.9 ** 3 * (to - 1) ** 3 / (3 * (to - 0.1) ** 4));
      expect(scalar([0, 1, 2], [0, 1e12 + 1, 2e12], { from: 0.1, to })).toBeCloseTo(expected, 12);
      expect(scalar([0, 1, 2], [0, 1, 0], { from: 0.1, to })).toBeCloseTo(expected, 12);
    }
  });
  it('preserves nonuniform affine drift and a small ripple when clipped', () => {
    const x = [0, 1, 49];
    const window = { from: 0.1, to: 48.9 };
    expect(scalar(x, [0, 1e12, 49e12], window)).toBe(0);
    expect(scalar(x, [0, 1e12 + 1, 49e12], window)).toBeCloseTo(triangleRms(1, 49, 0.1, 48.9), 12);
  });
  it('does not invent ripple from rounded chord slopes, including clipped windows', () => {
    const x = [0, 7, 14];
    const ripple = (33e12 + 0.125) - 33e12;
    for (const window of [{}, { from: 1, to: 13 }]) {
      expect(scalar(x, [0, 33e12, 66e12], window)).toBe(0);
      expect(scalar(x, [0, 33e12 + ripple, 66e12], window) / ripple)
        .toBeCloseTo(triangleRms(x[1] / x[2], 1, (window.from ?? 0) / x[2], (window.to ?? x[2]) / x[2]), 12);
    }
  });
  it('preserves exact affine knots despite rounded chord products', () => {
    const x = [0, 93, 97];
    const y = [0, 93000000000093, 97000000000097];
    const ripple = 0.125;
    for (const window of [{}, { from: 1, to: 96 }]) {
      expect(scalar(x, y, window)).toBe(0);
      expect(scalar(x, [y[0], y[1] + ripple, y[2]], window) / ripple)
        .toBeCloseTo(triangleRms(x[1] / x[2], 1, (window.from ?? 0) / x[2], (window.to ?? x[2]) / x[2]), 12);
    }
  });
  it('preserves affine knots and ripple under large power-of-two time scaling', () => {
    const s = 2 ** 930;
    const x = [0, 93 * s, 97 * s];
    const y = [0, 93000000000093, 97000000000097];
    const ripple = 0.125;
    for (const window of [{}, { from: s, to: 96 * s }]) {
      expect(scalar(x, y, window)).toBe(0);
      expect(scalar(x, [0, y[1] + ripple, y[2]], window) / ripple)
        .toBeCloseTo(triangleRms(x[1] / x[2], 1, (window.from ?? 0) / x[2], (window.to ?? x[2]) / x[2]), 12);
    }
  });
  it('preserves affine knots and ripple under tiny power-of-two time scaling', () => {
    for (const exponent of [-1030, -1074]) {
      const s = 2 ** exponent;
      const x = [0, 93 * s, 97 * s];
      const y = [0, 93000000000093, 97000000000097];
      const ripple = 0.125;
      for (const window of [{}, { from: s, to: 96 * s }]) {
        expect(scalar(x, y, window)).toBe(0);
        expect(scalar(x, [0, y[1] + ripple, y[2]], window) / ripple)
          .toBeCloseTo(triangleRms(x[1] / x[2], 1, (window.from ?? 0) / x[2], (window.to ?? x[2]) / x[2]), 12);
      }
    }
  });
  it('preserves affine knots and ripple under large power-of-two amplitude scaling', () => {
    const x = [0, 93, 97];
    const s = 2 ** 920;
    const y = [0, 93000000000093 * s, 97000000000097 * s];
    const ripple = 0.125 * s;
    for (const window of [{}, { from: 1, to: 96 }]) {
      expect(scalar(x, y, window)).toBe(0);
      expect(scalar(x, [0, y[1] + ripple, y[2]], window) / ripple)
        .toBeCloseTo(triangleRms(x[1] / x[2], 1, (window.from ?? 0) / x[2], (window.to ?? x[2]) / x[2]), 12);
    }
  });
  it('preserves affine knots and ripple across combined binary scales', () => {
    for (const timeExponent of [-1074, 0, 930]) {
      for (const amplitudeExponent of [-1000, 0, 920]) {
        const t = 2 ** timeExponent;
        const s = 2 ** amplitudeExponent;
        const x = [0, 93 * t, 97 * t];
        const y = [0, 93000000000093 * s, 97000000000097 * s];
        const ripple = 0.125 * s;
        for (const window of [{}, { from: t, to: 96 * t }]) {
          expect(scalar(x, y, window)).toBe(0);
          expect(scalar(x, [0, y[1] + ripple, y[2]], window) / ripple)
            .toBeCloseTo(triangleRms(x[1] / x[2], 1, (window.from ?? 0) / x[2], (window.to ?? x[2]) / x[2]), 12);
        }
      }
    }
  });
  it('preserves narrow pulse energy even when normalized squared weights underflow', () => {
    for (const [width, duration] of [[1e-200, 1e200], [Number.MIN_VALUE, 1], [1e-100, 1e100]]) {
      const expected = Math.sqrt(width) / Math.sqrt(duration) * Math.sqrt(2 / 3);
      expect(scalar([0, width, 2 * width, duration], [0, 1, 0, 0]) / expected).toBeCloseTo(1, 13);
    }
  });
  it('handles a finite RMS despite an overflowing interior excursion', () => {
    const actual = scalar([0, 1, 2], [-1e308, 1e308, -1e308]);
    expect(actual / 1e308).toBeCloseTo(1 / Math.sqrt(3), 14);
  });
  it('avoids quantizing a subnormal chord slope', () => {
    const x = [0, 5e307, 1e308];
    expect(detrendedRms(x, [0, 5e-16, 1e-15], 0, 1e308)).toBe(0);
    const ripple = (5e-16 + 1e-18) - 5e-16;
    expect(detrendedRms(x, [0, 5e-16 + 1e-18, 1e-15], 0, 1e308) / ripple).toBeCloseTo(Math.sqrt(1 / 12), 14);
    expect(detrendedRms(x, [0, 1, 0], 0, 1e308)).toBeCloseTo(Math.sqrt(1 / 12), 14);
  });
  it('measures a finite triangle across an overflowing time window', () => {
    expect(scalar([-1e308, 0, 1e308], [0, 1, 0])).toBeCloseTo(Math.sqrt(1 / 12), 14);
    expect(scalar([-1e308, 8e307, 1e308], [0, 1, 0])).toBeCloseTo(triangleRms(1.8, 2, 0, 2), 14);
    expect(scalar([-1e308, 8e307, 1e308], [0, 1, 0], { from: -9e307, to: 9e307 }))
      .toBeCloseTo(triangleRms(1.8, 2, 0.1, 1.9), 14);
  });
  it('handles a finite clipped window whose enclosing knot span overflows', () => {
    expect(detrendedRms([-1e308, 0, 1e308], [0, 1, 0], -1e307, 1e307)).toBeCloseTo(Math.sqrt(1 / 1200), 12);
  });
  it('ignores samples before an exact window boundary', () => {
    expect(scalar([0, 2, 3, 4], [2 ** 54, 0, 1, 0], { from: 2, to: 4 })).toBeCloseTo(Math.sqrt(1 / 12), 12);
  });
  it('handles finite affine traces with unrepresentable slope or endpoint difference', () => {
    expect(scalar([0, 1e-310], [0, 1])).toBe(0);
    expect(scalar([0, 1], [-1e308, 1e308])).toBe(0);
  });
  it('uses step, voltage, differential and current selectors', () => {
    const a = trace([0, 1, 2], [0, 1, 0]).analyses[0];
    const analyses = [0, 1].map(index => ({ ...a, step: { index, parameter: 'r', value: index }, voltagesV: { out: [2, 3, 2], ref: [2, 2, 2] } }));
    const measured = measureResult({ status: 'complete', analyses }, [item, { ...item, step: 1, signal: 'v(out,ref)' }, { ...item, step: 1, signal: 'i(v1)' }, { ...item, step: 2 }]).measurements;
    expect(measured[0]).toMatchObject({ error: { code: 'AMBIGUOUS_ANALYSIS' } });
    expect(measured[3]).toMatchObject({ error: { code: 'UNKNOWN_STEP' } });
    for (const [result, unit] of [[measured[1], 'V'], [measured[2], 'A']] as const) {
      expect(result).toMatchObject({ unit });
      if (!('value' in result)) throw new Error(JSON.stringify(result));
      expect(Math.abs(result.value - Math.sqrt(1 / 12))).toBeLessThanOrEqual(1e-12);
    }
  });
  it('rejects invalid measurements and nonfinite waveforms with structured errors', () => {
    const base = trace([0, 1, 2], [0, 1, 0]);
    const cases = [{ from: 1, to: 1 }, { from: -1 }, { from: Infinity }, { at: 1 }, { value: 1 }, { referenceSignal: 'v(out)' }, { signal: 'v(missing)' }, { analysis: 9 }];
    const codes = ['INVALID_MEASUREMENT', 'OUT_OF_RANGE', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'UNKNOWN_SIGNAL', 'UNKNOWN_ANALYSIS'];
    expect(measureResult(base, cases.map(c => ({ ...item, ...c }))).measurements).toMatchObject(codes.map(code => ({ error: { code } })));
    expect(measureResult(trace([0], [1]), [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    expect(measureResult(trace([0, 1], [0, Infinity]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v1', unit: 'V' as const, values: [0, 1] }, voltagesV: { out: [0, 1] }, currentsA: {} }] };
    expect(measureResult(dc, [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    const validate = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_measure')!.inputSchema);
    for (const extra of [{ at: 1 }, { value: 1 }, { referenceSignal: 'v(out)' }, { lag: 1 }, { edge: 'rising' }]) expect(validate({ request, measurements: [{ ...item, ...extra }] }).valid).toBe(false);
  });
  it('advertises and executes a real MCP request', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    expect(validator.getValidator(tool.inputSchema)({ request, measurements: [item] }).valid).toBe(true);
    const response = await executeTool('spice_measure', { request, measurements: [item] });
    const result = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(result.unit).toBe('V');
    expect(Math.abs(result.value - Math.sqrt(1 / 12))).toBeLessThan(1e-8);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'detrended-rms', version: '1' });
    try {
      await server.connect(st); await client.connect(ct);
      const advertised = (await client.listTools()).tools.find(t => t.name === 'spice_measure')!;
      expect(validator.getValidator(advertised.inputSchema)({ request, measurements: [item] }).valid).toBe(true);
      const transported = await client.callTool({ name: 'spice_measure', arguments: { request, measurements: [item] } });
      expect(transported.structuredContent).toEqual(response.structuredContent);
    } finally { await client.close(); await server.close(); }
    console.info('detrended RMS MCP receipt', JSON.stringify({ expected: Math.sqrt(1 / 12), actual: result.value, absoluteError: Math.abs(result.value - Math.sqrt(1 / 12)) }));
  }, 60000);
});
