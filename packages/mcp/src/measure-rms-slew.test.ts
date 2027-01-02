import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { measureResult } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { createMcpServer } from './index.js';

// Self-authored PWL deck and analytic traces, MIT licensed with this repository.
const source = '* RMS slew triangle\nV1 out 0 PWL(0 0 1 2 3 0)\nR1 out 0 1k\n.tran 0.01 3\n.end';
const request = { apiVersion: '1', input: { format: 'spice', source } };
const item = { kind: 'rmsSlew', analysis: 0, signal: 'v(out)' };
const trace = (timeS: number[], values: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { out: values }, currentsA: { v1: values } }] });
const scalar = (x: number[], y: number[], extra = {}) => {
  const result = measureResult(trace(x, y), [{ ...item, ...extra }]).measurements[0];
  if (!('value' in result)) throw new Error(JSON.stringify(result));
  return result.value;
};

describe('RMS slew', () => {
  it('integrates original segment slopes over full and clipped windows', () => {
    const expected = Math.sqrt((4 * 1 + 1 * 2) / 3);
    const clipped = Math.sqrt((4 * 0.5 + 1 * 1) / 1.5);
    const actual = scalar([0, 1, 3], [0, 2, 0]);
    const actualClipped = scalar([0, 1, 3], [0, 2, 0], { from: 0.5, to: 2 });
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(actualClipped - clipped)).toBeLessThanOrEqual(1e-12);
    console.info('analytic RMS slew receipt', JSON.stringify({ expected, actual, clipped, actualClipped }));
  });
  it('handles constant, affine, descending, nonuniform, and translated traces', () => {
    expect(scalar([0, 1, 3], [7, 7, 7])).toBe(0);
    expect(scalar([0, 0.25, 2, 3], [7, 7.75, 13, 16])).toBeCloseTo(3, 12);
    expect(scalar([100, 101, 103], [0, -2, 0])).toBeCloseTo(Math.sqrt(2), 12);
  });
  it('preserves extreme finite results without squaring slopes', () => {
    for (const slope of [1e-200, 1e200]) expect(scalar([0, 1], [0, slope]) / slope).toBeCloseTo(1, 12);
    expect(scalar([-1e308, 1e308], [-1e308, 1e308])).toBeCloseTo(1, 12);
    expect(scalar([0, 1e-200, 1], [0, 1e200, 1e200]) / 1e300).toBeCloseTo(1, 12);
    expect(measureResult(trace([0, 1e-200], [0, 1e200]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
  });
  it('uses step, analysis, voltage, differential and current selectors', () => {
    const a = trace([0, 1, 3], [0, 2, 0]).analyses[0];
    const analyses = [0, 1].map(index => ({ ...a, analysisIndex: 4, step: { index, parameter: 'r', value: index }, voltagesV: { out: [2, 4, 2], ref: [2, 2, 2] } }));
    const measured = measureResult({ status: 'complete', analyses }, [{ ...item, analysis: 4 }, { ...item, analysis: 4, step: 1, signal: 'v(out,ref)' }, { ...item, analysis: 4, step: 1, signal: 'i(v1)' }, { ...item, analysis: 4, step: 2 }]).measurements;
    expect(measured[0]).toMatchObject({ error: { code: 'AMBIGUOUS_ANALYSIS' } });
    expect(measured[3]).toMatchObject({ error: { code: 'UNKNOWN_STEP' } });
    for (const [result, unit] of [[measured[1], 'V/s'], [measured[2], 'A/s']] as const) {
      expect(result).toMatchObject({ unit });
      if (!('value' in result)) throw new Error(JSON.stringify(result));
      expect(Math.abs(result.value - Math.sqrt(2))).toBeLessThanOrEqual(1e-12);
    }
  });
  it('rejects invalid measurements using existing structured errors', () => {
    const cases = [{ from: 1, to: 1 }, { from: -1 }, { from: 2, to: 1 }, { from: Infinity }, { at: 1 }, { value: 1 }, { referenceSignal: 'v(out)' }, { signal: 'v(missing)' }, { analysis: 9 }, { signal: undefined }, { extra: 1 }];
    const codes = ['INVALID_MEASUREMENT', 'OUT_OF_RANGE', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT', 'UNKNOWN_SIGNAL', 'UNKNOWN_ANALYSIS', 'INVALID_MEASUREMENT', 'INVALID_MEASUREMENT'];
    expect(measureResult(trace([0, 1, 3], [0, 2, 0]), cases.map(c => ({ ...item, ...c }))).measurements).toMatchObject(codes.map(code => ({ error: { code } })));
    expect(measureResult(trace([0], [1]), [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    expect(measureResult(trace([0, 1], [0, Infinity]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v1', unit: 'V' as const, values: [0, 1] }, voltagesV: { out: [0, 1] }, currentsA: {} }] };
    expect(measureResult(dc, [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    const validate = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_measure')!.inputSchema);
    for (const extra of [{ at: 1 }, { value: 1 }, { referenceSignal: 'v(out)' }, { lag: 1 }, { edge: 'rising' }, { extra: 1 }, { signal: undefined }]) expect(validate({ request, measurements: [{ ...item, ...extra }] }).valid).toBe(false);
  });
  it('advertises and executes a simulated PWL deck through the MCP server', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    expect(validator.getValidator(tool.inputSchema)({ request, measurements: [item] }).valid).toBe(true);
    const response = await executeTool('spice_measure', { request, measurements: [item] });
    expect(validator.getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
    const result = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(result.unit).toBe('V/s');
    expect(Math.abs(result.value - Math.sqrt(2))).toBeLessThan(1e-8);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'rms-slew', version: '1' });
    try {
      await server.connect(st); await client.connect(ct);
      const advertised = (await client.listTools()).tools.find(t => t.name === 'spice_measure')!;
      expect(validator.getValidator(advertised.inputSchema)({ request, measurements: [item] }).valid).toBe(true);
      expect(validator.getValidator(advertised.outputSchema!)(response.structuredContent).valid).toBe(true);
      const transported = await client.callTool({ name: 'spice_measure', arguments: { request, measurements: [item] } });
      expect(transported.structuredContent).toEqual(response.structuredContent);
    } finally { await client.close(); await server.close(); }
    console.info('MCP RMS slew receipt', JSON.stringify({ expected: Math.sqrt(2), actual: result.value }));
  }, 60000);
});
