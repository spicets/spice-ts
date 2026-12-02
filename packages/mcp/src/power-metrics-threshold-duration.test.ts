import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from '@spice-ts/core';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';
import { powerPlan, type PowerReport } from './power-metrics.js';

const netlist = 'V1 in 0 1\nR1 in 0 1\n.tran 0.1 1\n.end';
const tool = MCP_TOOLS.find(t => t.name === 'spice_power_metrics')!;
const validator = new AjvJsonSchemaValidator();
const inputValid = validator.getValidator(tool.inputSchema);
const outputValid = validator.getValidator(tool.outputSchema!);
const close = (actual: number, expected: number, tolerance = 1e-12) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);

async function synthetic(times: number[], v: number[], i: number[], levels: number[], window?: [number, number]) {
  const args = { netlist, elements: ['V1'], powerLevelsW: levels, ...(window ? { window } : {}) };
  const saved = structuredClone(args);
  expect(inputValid(args).valid).toBe(true);
  const response = await executeTool('spice_power_metrics', args, { simulate: async () => ({ status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS: times, voltagesV: { in: v }, currentsA: { V1: i } }] }) });
  expect(args).toEqual(saved);
  expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  expect(outputValid(response.structuredContent).valid).toBe(true);
  return (response.structuredContent as unknown as PowerReport).elements[0] as unknown as { powerLevelDurations: { powerLevelW: number; timeAboveS: number }[] };
}

describe('power threshold durations', () => {
  it('counts a representable endpoint increase above a threshold without midpoint rounding', async () => {
    const result = await synthetic([0, 1], [1, 1 + Number.EPSILON], [1, 1], [1]);
    expect(result.powerLevelDurations[0].timeAboveS).toBe(1);
  });
  it('retains crossings when the unscaled threshold difference overflows', async () => {
    const s = 2 ** 512; const t = 2 ** 511; const u = 2 ** 1023;
    const result = await synthetic([0, 1], [s, 2 * s], [1.25 * t, -0.625 * t], [-u]);
    close(result.powerLevelDurations[0].timeAboveS, (Math.sqrt(1105) - 5) / 30);
  });
  it('integrates linear and quadratic products, tangent roots and clipped windows', async () => {
    const times = [0, 1];
    for (const [v, i, levels, expected, window] of [
      [[0, 1], [1, 1], [0.25], [0.75], undefined],
      [[0, 1], [0, 1], [0.25], [0.5], undefined],
      [[0, 1], [1, 0], [0.1875, 0.25, 0.1875], [0.5, 0, 0.5], undefined],
      [[0, 1], [1, 0], [0.1875], [0.25], [0, 0.5]],
    ] as [number[], number[], number[], number[], [number, number] | undefined][]) {
      const report = await synthetic(times, v, i, levels, window);
      expect(report.powerLevelDurations.map(x => x.powerLevelW)).toEqual(levels);
      console.log(`analytic durations expected=${expected} actual=${report.powerLevelDurations.map(x => x.timeAboveS)}`);
      report.powerLevelDurations.forEach((x, j) => close(x.timeAboveS, expected[j]));
    }
  });
  it('handles signs, equality plateaus, endpoints and redundant nonuniform samples', async () => {
    const times = [0, 0.125, 0.625, 1];
    const r = await synthetic(times, times.map(t => t), times.map(() => -1), [-1, -0.5, 0, -0.5]);
    [1, 0.5, 0, 0.5].forEach((value, j) => close(r.powerLevelDurations[j].timeAboveS, value));
    const constant = await synthetic(times, times.map(() => 2), times.map(() => 1), [2, 1, 3]);
    [0, 1, 0].forEach((value, j) => close(constant.powerLevelDurations[j].timeAboveS, value));
    const endpoint = await synthetic([0, 1], [0, 1], [1, 1], [0, 1]);
    [1, 0].forEach((value, j) => close(endpoint.powerLevelDurations[j].timeAboveS, value));
  });
  it('uses differential terminal voltage and the selected element current sign', async () => {
    const deck = 'V1 p n 1\nR1 n 0 1\n.tran 0.1 1\n.end';
    const response = await executeTool('spice_power_metrics', { netlist: deck, elements: ['V1'], powerLevelsW: [-0.25, 0] }, {
      simulate: async () => ({ status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS: [0, 1], voltagesV: { p: [2, 3], n: [2, 2] }, currentsA: { V1: [1, -1] } }] }),
    });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as PowerReport;
    close(result.elements[0].powerLevelDurations![0].timeAboveS, (1 + Math.sqrt(3)) / 4);
    close(result.elements[0].powerLevelDurations![1].timeAboveS, 0.5);
  });
  it('validates bounded numeric arrays and preserves omitted output', async () => {
    for (const powerLevelsW of [[], Array(17).fill(1), null, '1', [null], ['1'], [Infinity], [NaN], [{}]]) {
      const args = { netlist, powerLevelsW };
      expect(inputValid(args).valid, `schema accepted ${String(powerLevelsW)}`).toBe(false);
      expect(await executeTool('spice_power_metrics', args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    expect(inputValid({ netlist, powerLevelsW: Array(16).fill(0) }).valid).toBe(true);
    const response = await executeTool('spice_power_metrics', { netlist });
    expect(response.isError).not.toBe(true);
    const enabled = await executeTool('spice_power_metrics', { netlist, powerLevelsW: [0] });
    const report = enabled.structuredContent as unknown as PowerReport;
    const stripped = { ...report, elements: report.elements.map(({ powerLevelDurations: _unused, ...element }) => element) };
    expect(stripped).toEqual(response.structuredContent);
    expect(outputValid({ ...report, elements: [{ ...report.elements[0], powerLevelDurations: [{ powerLevelW: 0 }] }] }).valid).toBe(false);
    for (const element of (response.structuredContent as unknown as PowerReport).elements) expect(element).not.toHaveProperty('powerLevelDurations');
  });
  it('replays a real PWL simulation and its clipped windows independently', async () => {
    const deck = 'V1 in 0 PWL(0 0 0.001 2 0.002 -1 0.003 1)\nR1 in out 2\nR2 out 0 2\n.tran 0.0001 0.003\n.end';
    const levels = [-0.5, -0.1, 0, 0.1, 0.5];
    const windows: [number, number][] = [[0.00035, 0.00165], [0.0011, 0.0028]];
    const args = { netlist: deck, elements: ['V1', 'R1'], powerLevelsW: levels, windows };
    const plan = powerPlan(args);
    if ('error' in plan) throw new Error('expected plan');
    let trace: Awaited<ReturnType<typeof simulateProtocolV1>> | undefined;
    const response = await executeTool('spice_power_metrics', args, { simulate: async request => { trace = await simulateProtocolV1(request); return trace; } });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(outputValid(response.structuredContent).valid).toBe(true);
    const report = response.structuredContent as unknown as PowerReport;
    const analysis = trace!.analyses[0];
    if (analysis.type !== 'tran') throw new Error('expected transient');
    let maxError = 0;
    for (const [wi, window] of windows.entries()) {
      const standalone = await executeTool('spice_power_metrics', { ...args, windows: undefined, window });
      expect(standalone.isError).not.toBe(true);
      expect(report.windowResults![wi]).toEqual(standalone.structuredContent);
      for (const [index, probe] of plan.probes.entries()) {
        const values = (name: string) => /^(0|gnd)$/i.test(name) ? analysis.timeS.map(() => 0) : Object.entries(analysis.voltagesV).find(([key]) => key.toLowerCase() === name.toLowerCase())![1];
        const pos = values(probe.positive); const neg = values(probe.negative);
        const current = Object.entries(analysis.currentsA).find(([key]) => key.toLowerCase() === probe.branch.toLowerCase())![1];
        const durations = (report.windowResults![wi].elements[index] as unknown as { powerLevelDurations: { timeAboveS: number }[] }).powerLevelDurations;
        for (const [j, level] of levels.entries()) {
          let total = 0;
          for (let k = 1; k < analysis.timeS.length; k++) {
            const t0 = analysis.timeS[k - 1]; const t1 = analysis.timeS[k];
            const lo = Math.max(t0, window[0]); const hi = Math.min(t1, window[1]);
            if (hi <= lo) continue;
            const v0 = pos[k - 1] - neg[k - 1]; const dv = pos[k] - neg[k] - v0;
            const i0 = current[k - 1]; const di = current[k] - i0;
            const a = dv * di; const b = v0 * di + i0 * dv; const c = v0 * i0 - level;
            const cuts = [(lo - t0) / (t1 - t0), (hi - t0) / (t1 - t0)];
            const disc = b * b - 4 * a * c;
            const roots = a === 0 ? (b === 0 ? [] : [-c / b]) : disc < 0 ? [] : [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)];
            for (const root of roots) if (root > cuts[0] && root < cuts[1]) cuts.push(root);
            cuts.sort((x, y) => x - y);
            for (let n = 1; n < cuts.length; n++) { const x = (cuts[n - 1] + cuts[n]) / 2; if ((v0 + dv * x) * (i0 + di * x) > level) total += (cuts[n] - cuts[n - 1]) * (t1 - t0); }
          }
          maxError = Math.max(maxError, Math.abs(durations[j].timeAboveS - total));
        }
      }
    }
    console.log(`real replay maximum duration error: ${maxError} s`);
    close(maxError, 0, 1e-9);
  });
});
