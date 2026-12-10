import { describe, expect, it } from 'vitest';
import { executeTool } from './server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { createMcpServer } from './index.js';

const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source: '* test\nVin in 0 0\nR1 in 0 1k\n.dc Vin 0 3 1\n.end' } };
const base = { request, sweptSource: 'Vin', output: 'v(out)', inputRangeV: [0.5, 2.5] };
const trace = (values: number[], out: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'Vin', unit: 'V' as const, values }, voltagesV: { out }, currentsA: {} }] });

describe('bounded DC transfer area', () => {
  it('integrates a clipped linear transfer over source voltage', async () => {
    const response = await executeTool('spice_dc_metrics', base, { simulate: async () => trace([0, 1, 2, 3], [1, 3, 5, 7]) });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ transferArea: { signedIntegralV2: 8, meanOutputV: 4 } });
  });
  it.each([
    [[0, 0.25, 2, 3], [2, 2, 2, 2], [0.5, 2.5], 4, 2],
    [[0, 1, 3], [-2, -2, -2], [0.5, 2.5], -4, -2],
    [[0, 1, 3], [-1, 0, 2], [0, 2], 0, 0],
    [[0, 1, 3], [0, 2, 0], [0.5, 2], 2.25, 1.5],
    [[3, 2, 1, 0], [7, 5, 3, 1], [0.5, 2.5], 8, 4],
  ])('integrates independent piecewise-linear cases %#', async (axis, out, range, area, mean) => {
    const response = await executeTool('spice_dc_metrics', { ...base, inputRangeV: range }, { simulate: async () => trace(axis as number[], out as number[]) });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ transferArea: { signedIntegralV2: area, meanOutputV: mean } });
  });
  it('uses source rather than an explicitly selected input node and supports differential output', async () => {
    const result = trace([0, 1, 2, 3], [1, 3, 5, 7]);
    const analysis = result.analyses[0];
    const simulate = async () => ({ ...result, analyses: [{ ...analysis, voltagesV: { ...analysis.voltagesV, ref: [1, 1, 1, 1], input: [0, 10, 20, 30] } }] });
    const response = await executeTool('spice_dc_metrics', { ...base, output: 'v(out,ref)', input: 'v(input)' }, { simulate });
    expect(response.structuredContent).toMatchObject({ transferArea: { signedIntegralV2: 6, meanOutputV: 3 } });
    const plain = await executeTool('spice_dc_metrics', { request, sweptSource: 'Vin', output: 'v(out)' }, { simulate });
    const measured = await executeTool('spice_dc_metrics', base, { simulate });
    const { transferArea: _area, ...rest } = measured.structuredContent as Record<string, unknown>;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(plain.structuredContent));
  });
  it('rejects invalid bounds, ambiguous traces, current sources and nonrepresentable arithmetic', async () => {
    const valid = trace([0, 1, 2, 3], [1, 3, 5, 7]);
    const simulate = async () => valid;
    for (const inputRangeV of [[2, 1], [1, 1], [-1, 1], [0, 4], [NaN, 1], [0, Infinity], [0], [0, 1, 2], 'bad']) {
      expect(await executeTool('spice_dc_metrics', { ...base, inputRangeV }, { simulate })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    const ambiguous = { ...valid, analyses: [valid.analyses[0], valid.analyses[0]] };
    const wrongUnit = { ...valid, analyses: [{ ...valid.analyses[0], axis: { name: 'Vin', unit: 'A' as const, values: [0, 1, 2, 3] } }] };
    for (const result of [ambiguous, wrongUnit, trace([0, 1, 1, 3], [1, 3, 5, 7]), trace([0, 1, 2, 3], [1e308, 1e308, 1e308, 1e308]), trace([0, 1, 2, 3], [Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE])]) {
      expect(await executeTool('spice_dc_metrics', base, { simulate: async () => result })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    const current = { ...valid, analyses: [{ ...valid.analyses[0], axis: { name: 'I1', unit: 'A' as const, values: [0, 1, 2, 3] } }] };
    expect(await executeTool('spice_dc_metrics', { ...base, sweptSource: 'I1', input: 'v(out)' }, { simulate: async () => current })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
  it('advertises schemas and executes a real RC divider over MCP', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'dc-area-test', version: '1' });
    try {
      await server.connect(st); await client.connect(ct);
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_dc_metrics')!;
      expect(tool.inputSchema.properties?.inputRangeV).toMatchObject({ type: 'array', minItems: 2, maxItems: 2 });
      const source = '* RC divider\nVin in 0 0\nR1 in out 1k\nR2 out 0 1k\nC1 out 0 1u\n.dc Vin 0 3 0.25\n.end';
      const args = { ...base, request: { apiVersion: '1', input: { format: 'spice', source } } };
      const validator = new AjvJsonSchemaValidator();
      expect(validator.getValidator(tool.inputSchema)(args).valid).toBe(true);
      const response = await client.callTool({ name: tool.name, arguments: args });
      expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
      expect(validator.getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
      const area = (response.structuredContent as { transferArea: { signedIntegralV2: number; meanOutputV: number } }).transferArea;
      for (const [actual, expected] of [[area.signedIntegralV2, 1.5], [area.meanOutputV, 0.75]]) {
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected));
        console.log(`analytic expected=${expected} actual=${actual} absoluteError=${Math.abs(actual - expected)}`);
      }
    } finally { await client.close(); await server.close(); }
  });
});
