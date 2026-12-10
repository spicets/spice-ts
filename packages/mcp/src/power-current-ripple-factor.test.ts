import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { powerMetrics, powerMetricsArgs, powerPlan, type PowerReport } from './power-metrics.js';
import { executeTool, MCP_TOOLS } from './server.js';

const netlist = 'V1 in 0 1\n.tran 0.1 1\n.end';
const tool = MCP_TOOLS.find(t => t.name === 'spice_power_metrics')!;
const validator = new AjvJsonSchemaValidator();
const inputValid = validator.getValidator(tool.inputSchema);
const outputValid = validator.getValidator(tool.outputSchema!);
const trace = (timeS: number[], current: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0,
  timeS, voltagesV: { in: timeS.map(() => 0) }, currentsA: { V1: current } }] });
function synthetic(timeS: number[], current: number[], options: { window?: [number, number]; windows?: [number, number][]; includeCurrentRipple?: boolean; includeCharge?: boolean; includeCurrentRippleFactor?: boolean } = { includeCurrentRippleFactor: true }) {
  const plan = powerPlan({ netlist, elements: ['V1'], ...options });
  if ('error' in plan) throw new Error('Expected plan');
  return powerMetrics(trace(timeS, current), plan);
}
function close(actual: number | null | undefined, expected: number) {
  expect(actual).toEqual(expect.any(Number));
  expect(Math.abs(actual! - expected)).toBeLessThan(1e-10);
}

describe('normalized RMS current ripple factor', () => {
  it('reports zero for constant DC current', () => {
    expect(synthetic([0, 1], [9, 9]).elements[0]).toMatchObject({ currentRippleFactor: 0 });
  });
  it('integrates a biased triangle in time and is invariant under current reversal', () => {
    for (const sign of [1, -1]) {
      const e = synthetic([0, 0.25, 1], [2, 4, 2].map(x => x * sign), { includeCurrentRippleFactor: true, includeCurrentRipple: true, includeCharge: true }).elements[0];
      close(e.averageCurrentA, 3 * sign);
      close(e.rmsAcCurrentA, 1 / Math.sqrt(3));
      close(e.currentRippleFactor, 1 / (3 * Math.sqrt(3)));
      expect(e).not.toHaveProperty('currentRippleFactorReason');
    }
  });
  it('reports null and a reason for exactly zero mean without an epsilon cutoff', () => {
    expect(synthetic([0, 1], [-1, 1]).elements[0]).toMatchObject({ currentRippleFactor: null, currentRippleFactorReason: 'zero_mean_current' });
    const e = synthetic([0, 1], [1e-12, 3e-12]).elements[0];
    close(e.currentRippleFactor, 1 / Math.sqrt(12));
    expect(e).not.toHaveProperty('currentRippleFactorReason');
    const nearZero = synthetic([0, 1], [-1, 1 + 2 ** -40]).elements[0];
    expect(nearZero.currentRippleFactor).toBeGreaterThan(1e11);
    expect(nearZero).not.toHaveProperty('currentRippleFactorReason');
  });
  it('weights clipped and multiple windows independently', () => {
    const report = synthetic([0, 0.25, 1], [2, 4, 2], { includeCurrentRippleFactor: true, window: [0, 0.125], windows: [[0.25, 1], [0, 0.125]] });
    close(report.elements[0].currentRippleFactor, 1 / (5 * Math.sqrt(3)));
    close(report.windowResults![0].elements[0].currentRippleFactor, 1 / (3 * Math.sqrt(3)));
    close(report.windowResults![1].elements[0].currentRippleFactor, 1 / (5 * Math.sqrt(3)));
  });
  it('leaves the default and false outputs unchanged', () => {
    const omitted = synthetic([0, 1], [1, 3], {});
    expect(synthetic([0, 1], [1, 3], { includeCurrentRippleFactor: false })).toEqual(omitted);
    expect(omitted.elements[0]).not.toHaveProperty('currentRippleFactor');
    const enabled = synthetic([0, 1], [1, 3]);
    expect(enabled.elements[0]).not.toHaveProperty('rmsAcCurrentA');
    expect(enabled.elements[0]).not.toHaveProperty('averageCurrentA');
  });
  it.each(['true', 1, null, {}, []])('rejects malformed flag %j', async value => {
    expect(inputValid({ netlist, includeCurrentRippleFactor: value }).valid).toBe(false);
    expect(() => powerMetricsArgs({ netlist, includeCurrentRippleFactor: value })).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(await executeTool(tool.name, { netlist, includeCurrentRippleFactor: value })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
  it('executes the tool with valid schemas and reports window results', async () => {
    const args = { netlist, elements: ['V1'], includeCurrentRippleFactor: true, windows: [[0, 0.125], [0.25, 1]] };
    expect(inputValid(args).valid).toBe(true);
    const response = await executeTool(tool.name, args, { simulate: async () => trace([0, 0.25, 1], [2, 4, 2]) });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(outputValid(response.structuredContent).valid).toBe(true);
    const report = response.structuredContent as unknown as PowerReport;
    close(report.elements[0].currentRippleFactor, 1 / (3 * Math.sqrt(3)));
    close(report.windowResults![0].elements[0].currentRippleFactor, 1 / (5 * Math.sqrt(3)));
    const zero = await executeTool(tool.name, { netlist, elements: ['V1'], includeCurrentRippleFactor: true }, { simulate: async () => trace([0, 1], [-1, 1]) });
    expect(outputValid(zero.structuredContent).valid).toBe(true);
    expect((zero.structuredContent as unknown as PowerReport).elements[0]).toMatchObject({ currentRippleFactor: null, currentRippleFactorReason: 'zero_mean_current' });
  });
  it('runs a real transient through the MCP tool', async () => {
    const response = await executeTool(tool.name, { netlist: 'V1 in 0 1\nR1 in 0 1k\n.tran 10u 1m\n.end', elements: ['R1'], includeCurrentRippleFactor: true });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(outputValid(response.structuredContent).valid).toBe(true);
    close((response.structuredContent as unknown as PowerReport).elements[0].currentRippleFactor, 0);
  });
});
