import { describe, expect, it, vi } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';

const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source: '* resistor\nVin out 0 0\nR1 out 0 1k\n.dc Vin 0 2 1\n.end' } };
const base = { request, sweptSource: 'Vin', output: 'v(out)', currentSignal: 'i(Vin)', includePowerExtrema: true };
const tool = MCP_TOOLS.find(t => t.name === 'spice_dc_metrics')!;
const trace = (axis: number[], voltage: number[], current: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'Vin', unit: 'V' as const, values: axis }, voltagesV: { out: voltage }, currentsA: { vin: current } }] });

describe('DC power extrema', () => {
  it.each([false, true])('finds the interior quadratic extremum and traversal tie (reverse=%s)', async reverse => {
    const result = trace(reverse ? [1, 0] : [0, 1], reverse ? [1, 0] : [0, 1], reverse ? [0, 1] : [1, 0]);
    const simulate = vi.fn(async () => result);
    const response = await executeTool(tool.name, base, { simulate });
    expect(simulate).toHaveBeenCalledTimes(1);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: 0, sweepPoint: reverse ? 1 : 0 }, max: { powerW: 0.25, sweepPoint: 0.5 } } });
  });
  it('returns signed resistor power via real simulator and validates discovery schemas', async () => {
    const simulate = vi.fn(simulateProtocolV1);
    const response = await executeTool(tool.name, base, { simulate });
    expect(simulate).toHaveBeenCalledTimes(1);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: -0.004, sweepPoint: 2 }, max: { powerW: 0, sweepPoint: 0 } } });
    const validator = new AjvJsonSchemaValidator();
    expect(validator.getValidator(tool.inputSchema)(base).valid).toBe(true);
    expect(validator.getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
  });

  it('finds negative interior power and signed differential voltage', async () => {
    const result = trace([0, 1], [0, 1], [-1, 0]);
    const response = await executeTool(tool.name, { ...base, output: 'v(out,0)' }, { simulate: async () => result });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: -0.25, sweepPoint: 0.5 }, max: { powerW: 0, sweepPoint: 0 } } });
    const inverse = await executeTool(tool.name, { ...base, output: 'v(0,out)' }, { simulate: async () => result });
    expect(inverse.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: 0, sweepPoint: 0 }, max: { powerW: 0.25, sweepPoint: 0.5 } } });
  });

  it('handles uneven segments, negative values and constant-power traversal ties', async () => {
    const result = trace([-2, -1, 2, 5], [-2, -1, 2, 5], [-2, -1, -1, 0]);
    const response = await executeTool(tool.name, base, { simulate: async () => result });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: expect.closeTo(-25 / 12, 12), sweepPoint: 2.5 }, max: { powerW: 4, sweepPoint: -2 } } });
    const constant = trace([3, 1, 0], [-2, -2, -2], [-3, -3, -3]);
    const ties = await executeTool(tool.name, base, { simulate: async () => constant });
    expect(ties.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: 6, sweepPoint: 3 }, max: { powerW: 6, sweepPoint: 3 } } });
  });

  it('selects only the requested analysis and step', async () => {
    const a = trace([0, 1], [0, 1], [1, 0]).analyses[0];
    const result = { status: 'complete' as const, analyses: [
      { ...a, analysisIndex: 2, step: { index: 0, parameter: 'R', value: 1 } },
      { ...a, analysisIndex: 2, step: { index: 1, parameter: 'R', value: 2 }, currentsA: { vin: [-1, 0] } },
      { ...a, analysisIndex: 3, step: { index: 1, parameter: 'R', value: 2 } },
    ] };
    const response = await executeTool(tool.name, { ...base, analysis: 2, step: 1 }, { simulate: async () => result });
    expect(response.structuredContent).toMatchObject({ powerExtrema: { min: { powerW: -0.25, sweepPoint: 0.5 }, max: { powerW: 0, sweepPoint: 0 } } });
    expect(await executeTool(tool.name, base, { simulate: async () => result })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });

  it('preserves default shape and rejects invalid schema combinations', async () => {
    const { currentSignal: _current, includePowerExtrema: _flag, ...plain } = base;
    const simulate = async () => trace([0, 1], [0, 1], [1, 0]);
    const a = await executeTool(tool.name, plain, { simulate });
    const b = await executeTool(tool.name, { ...plain, includePowerExtrema: false }, { simulate });
    expect(b.structuredContent).toEqual(a.structuredContent);
    expect(a.structuredContent).not.toHaveProperty('powerExtrema');
    const validator = new AjvJsonSchemaValidator();
    const input = validator.getValidator(tool.inputSchema); const output = validator.getValidator(tool.outputSchema!);
    for (const extra of [{ currentSignal: undefined }, { includePowerExtrema: 'yes' }, { includeSpotResistance: true, sweepPoints: [0] }, { includePowerExtrema: false }]) {
      const args = { ...base, ...extra };
      expect(input(args).valid).toBe(false);
      const result = await executeTool(tool.name, args, { simulate });
      expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
      expect(output(result.structuredContent).valid).toBe(true);
    }
  });

  it('rejects malformed vectors, nonrepresentable power and invalid sweep units or source', async () => {
    const broken = [trace([0, 1], [0, 1], [1]), trace([0, 1], [0, NaN], [1, 0]), trace([0, 1], [1e200, 1e200], [1e200, 1e200]), trace([0, 1], [1e-200, 1e-200], [1e-200, 1e-200])];
    for (const result of broken) {
      expect(await executeTool(tool.name, base, { simulate: async () => result })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    const data = trace([0, 1], [0, 1], [1, 0]);
    const wrongUnit = { ...data, analyses: [{ ...data.analyses[0], axis: { name: 'Vin', unit: 'A' as const, values: [0, 1] } }] };
    expect(await executeTool(tool.name, base, { simulate: async () => wrongUnit })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    const wrongSource = { ...data, analyses: [{ ...data.analyses[0], axis: { name: 'I1', unit: 'V' as const, values: [0, 1] } }] };
    expect(await executeTool(tool.name, { ...base, sweptSource: 'I1' }, { simulate: async () => wrongSource })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
});
