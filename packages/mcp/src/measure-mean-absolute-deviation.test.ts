import { describe, expect, it } from 'vitest';
import { measureResult } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const spec = { kind: 'meanAbsoluteDeviation', analysis: 0, signal: 'v(x)' };
const trace = (timeS: number[], x: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { x }, currentsA: {} }] });

describe('mean absolute deviation', () => {
  it('integrates a linear ramp across its mean', () => {
    expect(measureResult(trace([0, 1], [0, 1]), [spec]).measurements[0]).toEqual({ value: 0.25, unit: 'V' });
  });
  it('handles clipping, differential voltage, current and step selection', () => {
    const analysis = { type: 'tran' as const, analysisIndex: 0, timeS: [0, 1], voltagesV: { x: [0, 2], y: [0, 1] }, currentsA: { src: [0, -4] } };
    const result = { status: 'complete' as const, analyses: [0, 1].map(index => ({ ...analysis, step: { index, parameter: 'r', value: index } })) };
    const measured = measureResult(result, [spec, { ...spec, step: 1, signal: 'v(x,y)', from: 0.25, to: 0.75 }, { ...spec, step: 0, signal: 'i(src)' }, { ...spec, step: 3 }]).measurements;
    expect(measured).toMatchObject([{ error: { code: 'AMBIGUOUS_ANALYSIS' } }, { value: 0.125, unit: 'V' }, { value: 1, unit: 'A' }, { error: { code: 'UNKNOWN_STEP' } }]);
  });
  it('rejects invalid requests and non-transient analyses', () => {
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v', unit: 'V' as const, values: [0, 1] }, voltagesV: { x: [0, 1] }, currentsA: {} }] };
    expect(measureResult(dc, [spec]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    const invalid = [{ ...spec, from: 0.5, to: 0.5 }, { ...spec, at: 1 }, { ...spec, referenceSignal: 'v(x)' }, { ...spec, signal: '' }];
    expect(measureResult(trace([0, 1], [0, 1]), invalid).measurements).toMatchObject(invalid.map(() => ({ error: { code: 'INVALID_MEASUREMENT' } })));
    const extreme = { status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS: [0, 1], voltagesV: { x: [1e308, 1e308], y: [-1e308, -1e308] }, currentsA: {} }] };
    expect(measureResult(extreme, [{ ...spec, signal: 'v(x,y)' }]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
  });
  it('advertises and executes the public MCP tool', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    const validator = new AjvJsonSchemaValidator();
    const input = validator.getValidator(tool.inputSchema);
    const output = validator.getValidator(tool.outputSchema!);
    const request = { apiVersion: '1', input: { format: 'spice', source: '* ramp\nV1 x 0 PWL(0 0 1 1)\nR1 x 0 1k\n.tran 0.01 1\n.end' } };
    expect(input({ request, measurements: [spec] }).valid).toBe(true);
    expect(input({ request, measurements: [{ ...spec, at: 1 }] }).valid).toBe(false);
    const result = await executeTool('spice_measure', { request, measurements: [spec] });
    expect(result.isError).not.toBe(true);
    expect(output(result.structuredContent).valid).toBe(true);
    const value = (result.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    expect(value.unit).toBe('V');
    expect(value.value).toBeCloseTo(0.25, 10);
  });
});
