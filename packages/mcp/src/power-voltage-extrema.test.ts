import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { createMcpServer } from './index.js';
import { powerMetrics, powerPlan, powerMetricsArgs } from './power-metrics.js';

const netlist = 'V1 p n 1\nR1 p n 1k\n.tran 1 3\n.end';
const extrema = (minimumVoltageV: number, minimumVoltageTimeS: number, maximumVoltageV: number, maximumVoltageTimeS: number) =>
  ({ minimumVoltageV, minimumVoltageTimeS, maximumVoltageV, maximumVoltageTimeS });

function synthetic(timeS: number[], positive: number[], negative: number[], options: Record<string, unknown> = {}) {
  const plan = powerPlan({ netlist, elements: ['V1'], ...options });
  if ('error' in plan) throw new Error('Expected transient plan');
  return powerMetrics({ status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS,
    voltagesV: { p: positive, n: negative }, currentsA: { V1: timeS.map(() => 1) } }] }, plan);
}

describe('signed voltage extrema', () => {
  it('finds clipped extrema on independent nonuniform terminal samples', () => {
    const report = synthetic([0, 1, 3], [1, 7, 3], [3, 3, 3], { window: [0.5, 2], includeVoltageExtrema: true });
    expect(report.elements[0]).toMatchObject(extrema(1, 0.5, 4, 1));
  });

  it('reports full and independent windows and reversed non-ground terminals', () => {
    const report = synthetic([0, 1, 3], [1, 7, 3], [3, 3, 3], { includeVoltageExtrema: true, windows: [[0, 0.5], [2, 3]] });
    expect(report.elements[0]).toMatchObject(extrema(-2, 0, 4, 1));
    expect(report.windowResults![0].elements[0]).toMatchObject(extrema(-2, 0, 1, 0.5));
    expect(report.windowResults![1].elements[0]).toMatchObject(extrema(0, 3, 2, 2));
    expect(synthetic([0, 1, 3], [3, 3, 3], [1, 7, 3], { includeVoltageExtrema: true }).elements[0])
      .toMatchObject(extrema(-4, 1, 2, 0));
  });

  it.each([0, -3, 5, 1e-17])('keeps constant voltage %s and earliest time', value => {
    expect(synthetic([0, 1, 3], [value, value, value], [0, 0, 0], { window: [0.5, 2], includeVoltageExtrema: true }).elements[0])
      .toMatchObject(extrema(value, 0.5, value, 0.5));
  });

  it('preserves earliest repeated extrema and tiny nonzero samples', () => {
    expect(synthetic([0, 1, 2, 3, 4], [-1, 3, -1, 3, 0], [0, 0, 0, 0, 0], { includeVoltageExtrema: true }).elements[0])
      .toMatchObject(extrema(-1, 0, 3, 1));
    expect(synthetic([0, 1, 2], [1, 1e-17, 1e-17], [0, 0, 0], { includeVoltageExtrema: true }).elements[0])
      .toMatchObject(extrema(1e-17, 1, 1, 0));
  });

  it('keeps omitted and false responses unchanged and rejects invalid data', () => {
    const args: [number[], number[], number[]] = [[0, 1, 3], [1, 7, 3], [3, 3, 3]];
    const omitted = synthetic(...args);
    expect(synthetic(...args, { includeVoltageExtrema: false })).toEqual(omitted);
    expect(omitted.elements[0]).not.toHaveProperty('minimumVoltageV');
    expect(() => synthetic(...args, { window: [0, 4], includeVoltageExtrema: true })).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(() => synthetic([0, 1, 3], [1, Infinity, 3], [3, 3, 3], { includeVoltageExtrema: true })).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(() => powerMetricsArgs({ netlist, window: [2, 1], includeVoltageExtrema: true })).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
  });

  it('advertises and validates the option and reports real source and reversed load extrema over MCP', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: 'voltage-extrema-test', version: '1' });
    try {
      await server.connect(st); await client.connect(ct);
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_power_metrics')!;
      expect(tool.inputSchema.properties).toHaveProperty('includeVoltageExtrema', { type: 'boolean' });
      const validator = new AjvJsonSchemaValidator();
      const deck = 'V1 in 0 10\nR1 0 in 1k\n.tran 10u 1m\n.end';
      const args = { netlist: deck, elements: ['V1', 'R1'], includeVoltageExtrema: true };
      expect(validator.getValidator(tool.inputSchema)(args).valid).toBe(true);
      const result = await client.callTool({ name: tool.name, arguments: args });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      expect(validator.getValidator(tool.outputSchema!)(result.structuredContent).valid).toBe(true);
      const report = result.structuredContent as { elements: { name: string }[] };
      expect(report.elements.find(e => e.name === 'V1')).toMatchObject(extrema(10, 0, 10, 0));
      expect(report.elements.find(e => e.name === 'R1')).toMatchObject(extrema(-10, 0, -10, 0));
      for (const option of [{}, { includeVoltageExtrema: false }]) {
        const plain = await client.callTool({ name: tool.name, arguments: { netlist: deck, ...option } });
        expect(validator.getValidator(tool.outputSchema!)(plain.structuredContent).valid).toBe(true);
        expect((plain.structuredContent as { elements: object[] }).elements[0]).not.toHaveProperty('minimumVoltageV');
      }
      for (const invalid of ['true', 1, null, []]) {
        expect(validator.getValidator(tool.inputSchema)({ ...args, includeVoltageExtrema: invalid }).valid).toBe(false);
        const response = await client.callTool({ name: tool.name, arguments: { ...args, includeVoltageExtrema: invalid } });
        expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
      }
    } finally { await client.close(); await server.close(); }
  });
});
