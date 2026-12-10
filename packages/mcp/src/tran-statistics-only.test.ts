import { expect, it, vi } from 'vitest';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';

it('summarizes a steady resistor voltage without a transition', async () => {
  const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 2\nR1 out 0 1k\n.tran 1u 1m\n.end' } };
  const result = await executeTool('spice_tran_metrics', { request, signal: 'v(out)', statisticsOnly: true, includeSignalStatistics: true, includeStandardDeviation: true });
  expect(result.isError).not.toBe(true);
  const stats = (result.structuredContent as { signalStatistics: { mean: number; rms: number } }).signalStatistics;
  expect(Object.keys(result.structuredContent!)).toEqual(['signalStatistics']);
  expect(stats).toMatchObject({ peakToPeak: 0, unit: 'V', standardDeviation: 0 });
  expect(stats.mean).toBeCloseTo(2, 12); expect(stats.rms).toBeCloseTo(2, 12);
});

const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 2\nR1 out 0 1k\n.tran 1u 1m\n.end' } };
const trace = (index: number, scale = 1) => ({ type: 'tran' as const, analysisIndex: 2, step: { index, parameter: 'R', value: index }, timeS: [0, 1, 2], voltagesV: { out: [0, 2, 0].map(v => v * scale + 5), ref: [5, 5, 5] }, currentsA: { V1: [0, 2, 0].map(v => v * scale) } });
const data: SimulationResultV1 = { status: 'complete', analyses: [trace(0, 3), trace(1)] };
const args = { request, signal: 'v(out,ref)', analysis: 2, step: 1, statisticsOnly: true, includeSignalStatistics: true, includeStandardDeviation: true };
const call = (extra: Record<string, unknown> = {}) => executeTool('spice_tran_metrics', { ...args, ...extra }, { simulate: async () => data });

it('integrates a full and clipped triangle using one solve', async () => {
  const simulate = vi.fn(async () => data);
  for (const [timeRangeS, mean, rms, ripple] of [[undefined, 1, Math.sqrt(4 / 3), 2], [[0.5, 1.5], 1.5, Math.sqrt(7 / 3), 1]] as const) {
    const response = await executeTool('spice_tran_metrics', { ...args, ...(timeRangeS ? { timeRangeS } : {}) }, { simulate });
    expect(response.isError).not.toBe(true);
    const s = (response.structuredContent as { signalStatistics: { mean: number; rms: number; peakToPeak: number; unit: string; standardDeviation: number } }).signalStatistics;
    expect(s.mean).toBeCloseTo(mean, 12); expect(s.rms).toBeCloseTo(rms, 12); expect(s.peakToPeak).toBe(ripple); expect(s.unit).toBe('V');
    expect(s.standardDeviation).toBeCloseTo(ripple / Math.sqrt(12), 12);
  }
  expect(simulate).toHaveBeenCalledTimes(2);
  const current = await call({ signal: 'i(V1)' });
  expect(current.structuredContent).toMatchObject({ signalStatistics: { peakToPeak: 2, unit: 'A' } });
  expect((current.structuredContent as { signalStatistics: { mean: number } }).signalStatistics.mean).toBeCloseTo(1, 12);
});

it('validates options and both output shapes', async () => {
  const tool = MCP_TOOLS.find(t => t.name === 'spice_tran_metrics')!;
  const validator = new AjvJsonSchemaValidator(); const input = validator.getValidator(tool.inputSchema); const output = validator.getValidator(tool.outputSchema!);
  expect(input(args).valid).toBe(true); expect(input({ ...args, statisticsOnly: 'true' }).valid).toBe(false);
  const result = await call(); expect(output(result.structuredContent).valid).toBe(true);
  expect(output({ ...result.structuredContent, riseTimeS: 0 }).valid).toBe(false);
  for (const extra of [{ statisticsOnly: 'true' }, { includeSignalStatistics: false }, { referenceSignal: 'v(ref)' }, { initialValue: 0 }, { finalValue: 1 }, { settlingBandPercent: 2 }, { riseTimePercent: [10, 90] }, { unexpected: true }, { timeRangeS: [1, 1] }, { timeRangeS: [-1, 1] }, { timeRangeS: [0, 3] }]) {
    expect(await call(extra)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  }
  for (const statisticsOnly of [undefined, false]) {
    const legacy = await call({ statisticsOnly, includeStandardDeviation: false });
    expect(legacy.structuredContent).toMatchObject({ error: { code: 'NO_TRANSITION' } });
    expect(output(legacy.structuredContent).valid).toBe(true);
  }
});

it.each([1e-200, 1e200, -1e200])('preserves representable statistics at scale %s', async scale => {
  const scaled: SimulationResultV1 = { status: 'complete', analyses: [trace(1, scale)] };
  const response = await executeTool('spice_tran_metrics', { ...args, signal: 'i(V1)' }, { simulate: async () => scaled });
  const stats = (response.structuredContent as { signalStatistics: { mean: number; rms: number; peakToPeak: number; standardDeviation: number } }).signalStatistics;
  expect(stats.mean / scale).toBeCloseTo(1, 12); expect(stats.rms / Math.abs(scale)).toBeCloseTo(Math.sqrt(4 / 3), 12);
  expect(stats.peakToPeak / Math.abs(scale)).toBeCloseTo(2, 12); expect(stats.standardDeviation / Math.abs(scale)).toBeCloseTo(1 / Math.sqrt(3), 12);
});

it('preserves legacy successful results and unsettled failures when disabled', async () => {
  const ramp: SimulationResultV1 = { status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS: [0, 1, 2], voltagesV: { out: [0, 1, 1] }, currentsA: {} }] };
  const run = (statisticsOnly?: boolean) => executeTool('spice_tran_metrics', { request, signal: 'v(out)', includeSignalStatistics: true, ...(statisticsOnly === undefined ? {} : { statisticsOnly }) }, { simulate: async () => ramp });
  const omitted = await run(); const disabled = await run(false);
  expect(omitted.structuredContent).toEqual(disabled.structuredContent);
  expect(omitted.isError).not.toBe(true);
  const tool = MCP_TOOLS.find(t => t.name === 'spice_tran_metrics')!;
  expect(new AjvJsonSchemaValidator().getValidator(tool.outputSchema!)(omitted.structuredContent).valid).toBe(true);
  const unsettled: SimulationResultV1 = { status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS: [0, 1, 2], voltagesV: { out: [0, 0, 1] }, currentsA: {} }] };
  for (const statisticsOnly of [undefined, false]) {
    const result = await executeTool('spice_tran_metrics', { request, signal: 'v(out)', statisticsOnly }, { simulate: async () => unsettled });
    expect(result.structuredContent).toMatchObject({ error: { code: 'NOT_SETTLED' } });
  }
});
