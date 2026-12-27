import { expect, it } from 'vitest';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { histogramArgs, tranHistogram } from './tran-histogram.js';

const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\nR1 out 0 1k\n.tran 1 4\n.end' } };
const ramp: SimulationResultV1 = { status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS: [0, 4], voltagesV: { out: [0, 4] }, currentsA: {} }] };

it('discovers and integrates a ramp by time rather than sample count', async () => {
  expect(MCP_TOOLS.some(tool => tool.name === 'spice_tran_histogram')).toBe(true);
  const result = await executeTool('spice_tran_histogram', { request, signal: 'v(out)', edges: [0, 1, 3, 4] }, { simulate: async () => ramp });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({ edges: [0, 1, 3, 4], durationS: 4, unit: 'V', bins: [{ durationS: 1, fraction: 0.25 }, { durationS: 2, fraction: 0.5 }, { durationS: 1, fraction: 0.25 }] });
});

const trace = (timeS: number[], out: number[]): SimulationResultV1 => ({ status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS, voltagesV: { out, ref: out.map(() => 1) }, currentsA: { v1: out } }] });
const calculate = (result: SimulationResultV1, extra: Record<string, unknown> = {}) => tranHistogram(result, histogramArgs({ signal: 'v(out)', edges: [0, 1, 3, 4], ...extra }));
const durations = (result: ReturnType<typeof calculate>) => {
  if ('error' in result) throw new Error(result.error.message);
  return result.bins.map(bin => bin.durationS);
};

it('clips, reverses and preserves the integral across redundant knots and time translation', () => {
  durations(calculate(ramp, { timeRangeS: [0.5, 3.5] })).forEach((value, i) => expect(value).toBeCloseTo([0.5, 2, 0.5][i], 12));
  for (const result of [trace([0, 4], [4, 0]), trace([0, 0.2, 1.5, 4], [0, 0.2, 1.5, 4]), trace([100, 104], [0, 4])]) {
    durations(calculate(result)).forEach((value, i) => expect(value).toBeCloseTo([1, 2, 1][i], 12));
  }
});

it('clips the original segment without rounding its endpoint onto an edge', () => {
  const e = Number.EPSILON;
  const result = calculate(trace([0, 1], [1, 1 + 4 * e]), { edges: [1, 1 + 2 * e, 1 + 4 * e], timeRangeS: [0.25, 0.625] });
  expect(durations(result)).toEqual([0.25, 0.125]);
});

it('preserves narrow-bin occupancy across a wide amplitude range', () => {
  const n = 2 ** 53;
  for (const [times, samples, window] of [[[0, n], [-n, 2], [n - 2, n]], [[0, n], [2, -n], [0, 2]]]) {
    for (const timeRangeS of [undefined, window]) {
      durations(calculate(trace(times, samples), { edges: [0, 1, 2], timeRangeS })).forEach(value => expect(value).toBeCloseTo(1, 12));
    }
  }
});

it('clips accurately when crossing near zero between widely separated times', () => {
  const n = 2 ** 53;
  const result = calculate(trace([-n, n], [-1, 1]), { edges: [-1, 0, 1], timeRangeS: [0, 1] });
  expect(durations(result)).toEqual([0, 1]);
});

it('keeps buckets finite when a clipped segment spans extreme times', () => {
  const m = Number.MAX_VALUE;
  const result = calculate(trace([-m, m], [-1, 1]), { edges: [-1, 0, 1], timeRangeS: [m / 2, m] });
  if ('error' in result) throw new Error(result.error.message);
  expect([result.underflow, ...result.bins, result.overflow]).toEqual([
    { durationS: 0, fraction: 0 }, { durationS: 0, fraction: 0 },
    { durationS: m / 2, fraction: 1 }, { durationS: 0, fraction: 0 },
  ]);
  expect(JSON.stringify(result)).not.toContain('null');
});

it('assigns constants on edges and partitions underflow and overflow', () => {
  for (const [value, bucket] of [[-1, 0], [0, 1], [1, 2], [3, 3], [4, 3], [5, 4]]) {
    const result = calculate(trace([0, 1], [value, value]));
    if ('error' in result) throw new Error(result.error.message);
    expect([result.underflow, ...result.bins, result.overflow].map(b => b.durationS)).toEqual(Array.from({ length: 5 }, (_, i) => i === bucket ? 1 : 0));
  }
  const result = calculate(trace([0, 6], [-1, 5]));
  if ('error' in result) throw new Error(result.error.message);
  [result.underflow.durationS, ...result.bins.map(b => b.durationS), result.overflow.durationS].forEach((v, i) => expect(v).toBeCloseTo([1, 1, 2, 1, 1][i], 12));
  expect([result.underflow, ...result.bins, result.overflow].reduce((sum, b) => sum + b.fraction, 0)).toBeCloseTo(1, 12);
});

it.each([
  ['fraction rounding', [0, 0.1, 0.3, 0.9]],
  ['extreme duration', [0, 3 * 2 ** 970, Number.MAX_VALUE]],
])('bounds all buckets for redundant constant segments with %s', (_name, times) => {
  for (const [value, index] of [[-1, 0], [1, 1], [3, 2]]) {
    const result = calculate(trace(times, times.map(() => value)), { edges: [0, 2] });
    if ('error' in result) throw new Error(result.error.message);
    const buckets = [result.underflow, ...result.bins, result.overflow];
    expect(buckets).toEqual(buckets.map((_, i) => ({ durationS: i === index ? result.durationS : 0, fraction: i === index ? 1 : 0 })));
    expect(JSON.stringify(result)).not.toContain('null');
  }
});

it('selects differential voltage and current', () => {
  const result = trace([0, 4], [1, 5]);
  expect(durations(calculate(result, { signal: 'v(out,ref)' }))).toEqual([1, 2, 1]);
  const current = calculate(result, { signal: 'i(v1)', edges: [1, 2, 4, 5] });
  expect(durations(current)).toEqual([1, 2, 1]);
  if ('error' in current) throw new Error(current.error.message);
  expect(current.unit).toBe('A');
});

it('rejects invalid selectors, edges, windows and missing data', () => {
  for (const edges of [[0], [1, 1], [2, 1], [0, Infinity], [NaN, 1], Array.from({ length: 66 }, (_, i) => i)]) {
    expect(() => histogramArgs({ signal: 'v(out)', edges })).toThrow();
  }
  for (const extra of [{ timeRangeS: [1, 1] }, { timeRangeS: [0] }, { extra: 1 }]) expect(() => histogramArgs({ signal: 'v(out)', edges: [0, 1], ...extra })).toThrow();
  expect(calculate(ramp, { signal: 'v(missing)' })).toMatchObject({ error: { code: 'SIGNAL_NOT_FOUND' } });
  expect(calculate({ status: 'complete', analyses: [] })).toMatchObject({ error: { code: 'NOT_TRANSIENT' } });
});

it('keeps occupancy finite for extreme finite amplitudes', () => {
  const m = Number.MAX_VALUE;
  const result = calculate(trace([0, 2], [-m, m]), { edges: [-m, 0, m] });
  if ('error' in result) throw new Error(result.error.message);
  expect(result.bins.map(b => b.durationS)).toEqual([1, 1]);
  expect(JSON.stringify(result)).not.toMatch(/null/);
});

it('rejects invalid handler input before simulation with structured errors', async () => {
  for (const extra of [{ edges: [0, 0] }, { timeRangeS: [1, 1] }, { unexpected: true }, { signal: 'v(missing)' }]) {
    const response = await executeTool('spice_tran_histogram', { request, signal: 'v(out)', edges: [0, 1], ...extra }, { simulate: async () => ramp });
    expect(response.isError).toBe(true);
    expect(response.structuredContent).toMatchObject({ error: { code: 'signal' in extra ? 'SIGNAL_NOT_FOUND' : 'INVALID_REQUEST' } });
  }
});

it('integrates a self-authored PWL circuit through the real handler', async () => {
  const pwl = { apiVersion: '1', input: { format: 'spice', source: '* MIT-licensed self-authored ramp\nV1 out 0 PWL(0 0 4 4)\nR1 out 0 1k\n.tran 0.1 4\n.end' } };
  const response = await executeTool('spice_tran_histogram', { request: pwl, signal: 'v(out)', edges: [0, 1, 3, 4] });
  expect(response.isError).not.toBe(true);
  const content = response.structuredContent as { bins: { durationS: number }[] };
  content.bins.forEach((bin, i) => expect(bin.durationS).toBeCloseTo([1, 2, 1][i], 12));
});
