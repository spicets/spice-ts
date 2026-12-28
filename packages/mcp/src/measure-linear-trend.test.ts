import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { measureResult } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { createMcpServer } from './index.js';

// Self-authored analytic traces for issue #3031, distributed under the repository MIT license.
const trace = (timeS: number[], values: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { out: values }, currentsA: { V1: values } }] });
const item = { kind: 'linearTrend', analysis: 0, signal: 'v(out)' };
const value = (x: number[], y: number[], options = {}) => {
  const result = measureResult(trace(x, y), [{ ...item, ...options }]).measurements[0];
  expect(result).toHaveProperty('value');
  return (result as { value: number }).value;
};

describe('linearTrend', () => {
  it('fits a nonuniform ramp, constant and symmetric triangle', () => {
    expect(value([0, 0.1, 0.7, 2], [2, 2.3, 4.1, 8])).toBeCloseTo(3, 12);
    expect(value([0, 1, 2], [7, 7, 7])).toBe(0);
    expect(value([0, 1, 2], [0, 2, 0])).toBeCloseTo(0, 12);
  });
  it('matches analytic integration on a clipped asymmetric triangle and ignores collinear knots', () => {
    // Integral of (t - 1)*y(t) on [0.5, 1.5] is 1/24.
    const options = { from: 0.5, to: 1.5 };
    expect(value([0, 1, 3], [0, 2, 0], options)).toBeCloseTo(0.5, 12);
    expect(value([0, 0.5, 1, 1.5, 2, 3], [0, 1, 2, 1.5, 1, 0], options)).toBeCloseTo(0.5, 12);
  });
  it('does not use a remote excursion or lose a representable DC offset', () => {
    expect(value([0, 1, 2, 3], [1e16, 0, 1, 2], { from: 1, to: 3 })).toBeCloseTo(1, 12);
    expect(value([0, 1, 2], [1e15, 1e15 + 1, 1e15 + 2])).toBeCloseTo(1, 12);
  });
  it('retains a representable trend when the clipped time fraction underflows', () => {
    expect(value([0, 1e308], [0, 1e308], { from: 0, to: 1e-100 })).toBeCloseTo(1, 12);
    expect(value([0, 5e-101, 1e308], [0, 5e-101, 1e308], { from: 0, to: 1e-100 })).toBeCloseTo(1, 12);
  });
  it('preserves subnormal and overflow-scale representable slopes', () => {
    expect(value([0, 1], [0, 1e-323])).toBe(1e-323);
    expect(value([0, 1e308], [-1e308, 1e308])).toBeCloseTo(2, 12);
  });
  it('retains the trend from a narrow, high early ramp', () => {
    expect(value([0, 1e-200, 1], [0, 1e200, 1e200])).toBeCloseTo(3, 12);
  });
  it('retains a representable trend when normalized width underflows', () => {
    expect(value([0, 1e-200, 1e200], [0, 1e308, 1e308]) / 3e-292).toBeCloseTo(1, 12);
  });
  it('retains a small trend alongside cancelling large in-window excursions', () => {
    // Two symmetric large triangles contribute zero; the unit triangle has
    // area 1 and centroid 3 on [0,7], giving 12*(-0.5)/7^3.
    expect(value([0, 1, 2, 3, 4, 5, 6, 7], [0, 1e308, 0, 1, 0, 0, 1e308, 0])).toBeCloseTo(-6 / 343, 12);
  });
  it('uses the selected step and existing current and differential selectors', () => {
    const a = trace([0, 1, 2], [0, 1, 2]).analyses[0];
    const analyses = [0, 1].map(index => ({ ...a, step: { index, parameter: 'r', value: index }, voltagesV: { ...a.voltagesV, ref: [1, 1, 1] } }));
    const result = measureResult({ status: 'complete', analyses }, [item, { ...item, step: 1, signal: 'v(out,ref)' }, { ...item, step: 1, signal: 'i(v1)' }, { ...item, step: 2 }]).measurements;
    expect(result[0]).toMatchObject({ error: { code: 'AMBIGUOUS_ANALYSIS' } });
    expect(result[1]).toEqual({ value: 1, unit: 'V/s' });
    expect(result[2]).toEqual({ value: 1, unit: 'A/s' });
    expect(result[3]).toMatchObject({ error: { code: 'UNKNOWN_STEP' } });
  });
  it('reports invalid windows, data, fields, selectors and analyses', () => {
    const cases = [{ from: 1, to: 1 }, { from: 2, to: 1 }, { from: -1 }, { from: Infinity }, { at: 1 }, { signal: 'v(missing)' }, { analysis: 9 }];
    const codes = ['INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'OUT_OF_RANGE', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'UNKNOWN_SIGNAL', 'UNKNOWN_ANALYSIS'];
    expect(measureResult(trace([0, 1, 2], [0, 1, 2]), cases.map(c => ({ ...item, ...c }))).measurements).toMatchObject(codes.map(code => ({ error: { code } })));
    expect(measureResult(trace([0], [1]), [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    expect(measureResult(trace([0, 1], [0, Infinity]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
    expect(measureResult(trace([0, 1e-308], [0, 1e308]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
    expect(measureResult(trace([0, 1e308], [0, Number.MIN_VALUE]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'V1', unit: 'V' as const, values: [0, 1] }, voltagesV: { out: [0, 1] }, currentsA: {} }] };
    expect(measureResult(dc, [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });
  it('leaves pointwise slope unchanged', () => {
    expect(measureResult(trace([0, 1, 3], [0, 2, 0]), [{ ...item, kind: 'slope', at: 1 }]).measurements[0]).toEqual({ value: -1, unit: 'V/s' });
  });
  it('advertises and executes an actual MCP request', async () => {
    const request = { apiVersion: '1', input: { format: 'spice', source: '* trend\nV1 out 0 PWL(0 0 1 2 3 0)\nR1 out 0 1k\n.tran 0.01 3\n.end' } };
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    const validator = new AjvJsonSchemaValidator();
    const input = validator.getValidator(tool.inputSchema);
    expect(input({ request, measurements: [item] }).valid).toBe(true);
    for (const invalid of [{ at: 1 }, { value: 1 }, { edge: 'rising' }, { referenceSignal: 'v(out)' }]) expect(input({ request, measurements: [{ ...item, ...invalid }] }).valid).toBe(false);
    const response = await executeTool('spice_measure', { request, measurements: [{ ...item, from: 0.5, to: 1.5 }] });
    expect(response.isError).not.toBe(true);
    expect(validator.getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
    const result = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(result.unit).toBe('V/s');
    expect(result.value).toBeCloseTo(0.5, 9);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'linear-trend-test', version: '1' });
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const advertised = (await client.listTools()).tools.find(t => t.name === 'spice_measure')!;
      expect(validator.getValidator(advertised.inputSchema)({ request, measurements: [item] }).valid).toBe(true);
      const transported = await client.callTool({ name: 'spice_measure', arguments: { request, measurements: [{ ...item, from: 0.5, to: 1.5 }] } });
      expect(transported.isError).not.toBe(true);
      expect(transported.structuredContent).toEqual(response.structuredContent);
    } finally { await client.close(); await server.close(); }
    console.info('linearTrend MCP receipt', JSON.stringify({ expected: 0.5, actual: result.value, absoluteError: Math.abs(result.value - 0.5), transport: 'in-memory MCP' }));
  }, 60000);
});
