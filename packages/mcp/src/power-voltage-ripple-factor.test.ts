import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { powerMetrics, powerMetricsArgs, powerPlan, type PowerReport } from './power-metrics.js';
import { executeTool, MCP_TOOLS } from './server.js';

const netlist = 'V1 in 0 1\n.tran 0.1 1\n.end';
const tool = MCP_TOOLS.find(t => t.name === 'spice_power_metrics')!;
const validator = new AjvJsonSchemaValidator();
const inputValid = validator.getValidator(tool.inputSchema);
const outputValid = validator.getValidator(tool.outputSchema!);
const trace = (timeS: number[], voltage: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0,
  timeS, voltagesV: { in: voltage }, currentsA: { V1: timeS.map(() => 0) } }] });
function synthetic(timeS: number[], voltage: number[], options: { window?: [number, number]; windows?: [number, number][]; includeVoltageRipple?: boolean; includeVoltageRippleFactor?: boolean } = { includeVoltageRippleFactor: true }) {
  const plan = powerPlan({ netlist, elements: ['V1'], ...options });
  if ('error' in plan) throw new Error('Expected plan');
  return powerMetrics(trace(timeS, voltage), plan);
}
function close(actual: number | null | undefined, expected: number) {
  expect(actual).toEqual(expect.any(Number));
  expect(Math.abs(actual! - expected)).toBeLessThan(1e-10);
}

describe('normalized RMS voltage ripple factor', () => {
  it('reports zero and the average voltage for constant DC', () => {
    const report = synthetic([0, 1], [9, 9]);
    expect(report.elements[0]).toMatchObject({ averageVoltageV: 9, voltageRippleFactor: 0 });
    expect(outputValid(report).valid).toBe(true);
  });
  it('integrates a biased triangle with nonuniform time weights and reversed polarity', () => {
    for (const sign of [1, -1]) {
      const e = synthetic([0, 0.25, 1], [2, 4, 2].map(x => x * sign), { includeVoltageRippleFactor: true, includeVoltageRipple: true }).elements[0];
      close(e.averageVoltageV, 3 * sign);
      close(e.rmsAcVoltageV, 1 / Math.sqrt(3));
      close(e.voltageRippleFactor, 1 / (3 * Math.sqrt(3)));
      expect(e).not.toHaveProperty('voltageRippleFactorReason');
    }
  });
  it('classifies only an exactly zero mean as undefined', () => {
    const report = synthetic([0, 1], [-1, 1]);
    expect(report.elements[0]).toMatchObject({ averageVoltageV: 0, voltageRippleFactor: null, voltageRippleFactorReason: 'zero_mean_voltage' });
    expect(outputValid(report).valid).toBe(true);
    close(synthetic([0, 1], [1e-12, 3e-12]).elements[0].voltageRippleFactor, 1 / Math.sqrt(12));
    const nearZero = synthetic([0, 1], [-1, 1 + 2 ** -40]).elements[0];
    expect(nearZero.voltageRippleFactor).toBeGreaterThan(1e11);
    expect(nearZero).not.toHaveProperty('voltageRippleFactorReason');
  });
  it('weights clipped and multiple windows independently', () => {
    const report = synthetic([0, 0.25, 1], [2, 4, 2], { includeVoltageRippleFactor: true, window: [0, 0.125], windows: [[0.25, 1], [0, 0.125]] });
    close(report.elements[0].averageVoltageV, 2.5);
    close(report.elements[0].voltageRippleFactor, 1 / (5 * Math.sqrt(3)));
    close(report.windowResults![0].elements[0].averageVoltageV, 3);
    close(report.windowResults![0].elements[0].voltageRippleFactor, 1 / (3 * Math.sqrt(3)));
    close(report.windowResults![1].elements[0].voltageRippleFactor, 1 / (5 * Math.sqrt(3)));
    expect(outputValid(report).valid).toBe(true);
  });
  it('leaves default and false outputs unchanged', () => {
    const omitted = synthetic([0, 1], [1, 3], {});
    expect(synthetic([0, 1], [1, 3], { includeVoltageRippleFactor: false })).toEqual(omitted);
    expect(omitted.elements[0]).not.toHaveProperty('voltageRippleFactor');
    expect(omitted.elements[0]).not.toHaveProperty('averageVoltageV');
    expect(synthetic([0, 1], [1, 3]).elements[0]).not.toHaveProperty('rmsAcVoltageV');
  });
  it.each(['true', 1, null, {}, []])('rejects malformed flag %j', async value => {
    expect(inputValid({ netlist, includeVoltageRippleFactor: value }).valid).toBe(false);
    expect(() => powerMetricsArgs({ netlist, includeVoltageRippleFactor: value })).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(await executeTool(tool.name, { netlist, includeVoltageRippleFactor: value })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
  it('executes the tool with valid output schemas for regular and zero mean values', async () => {
    const args = { netlist, elements: ['V1'], includeVoltageRippleFactor: true, windows: [[0, 0.125], [0.25, 1]] };
    expect(inputValid(args).valid).toBe(true);
    const response = await executeTool(tool.name, args, { simulate: async () => trace([0, 0.25, 1], [2, 4, 2]) });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(outputValid(response.structuredContent).valid).toBe(true);
    const report = response.structuredContent as unknown as PowerReport;
    close(report.elements[0].voltageRippleFactor, 1 / (3 * Math.sqrt(3)));
    close(report.windowResults![0].elements[0].voltageRippleFactor, 1 / (5 * Math.sqrt(3)));
    const zero = await executeTool(tool.name, { netlist, elements: ['V1'], includeVoltageRippleFactor: true }, { simulate: async () => trace([0, 1], [-1, 1]) });
    expect(outputValid(zero.structuredContent).valid).toBe(true);
    expect((zero.structuredContent as unknown as PowerReport).elements[0]).toMatchObject({ averageVoltageV: 0, voltageRippleFactor: null, voltageRippleFactorReason: 'zero_mean_voltage' });
  });
  it('runs a real transient through the MCP tool', async () => {
    const response = await executeTool(tool.name, { netlist: 'V1 in 0 1\nR1 in 0 1k\n.tran 10u 1m\n.end', elements: ['R1'], includeVoltageRippleFactor: true });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(outputValid(response.structuredContent).valid).toBe(true);
    close((response.structuredContent as unknown as PowerReport).elements[0].voltageRippleFactor, 0);
  });
});
