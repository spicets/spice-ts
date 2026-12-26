import { expect, it } from 'vitest';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { tranMetrics } from './tran-metrics.js';
import { executeTool } from './server.js';

const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\n.tran 1 2\n.end' } };
const args = { signal: 'v(out)', analysis: 0, statisticsOnly: true, includeSignalStatistics: true, includeStandardDeviation: true };
const trace = (timeS: number[], out: number[]): SimulationResultV1 => ({ status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS, voltagesV: { out, ref: out.map(() => 2), diff: out.map(v => v + 2) }, currentsA: { V1: out } }] });

it('preserves constant statistics across an overflowing duration at both public boundaries', async () => {
  const data = trace([-1e308, 0, 1e308], [1, 1, 1]);
  const direct = tranMetrics(data, args);
  expect(direct).toMatchObject({ signalStatistics: { mean: expect.closeTo(1, 12), rms: expect.closeTo(1, 12), peakToPeak: 0, standardDeviation: 0, unit: 'V' } });
  const response = await executeTool('spice_tran_metrics', { request, ...args }, { simulate: async () => data });
  expect(response.structuredContent).toEqual(direct);
});

it.each([
  { time: [-1e308, -5e307, 1e308], values: [-1, -0.5, 1], range: undefined, mean: 0, rms: Math.sqrt(1 / 3), deviation: Math.sqrt(1 / 3) },
  { time: [-1e308, 1e308], values: [-1, 1], range: [-8e307, 8e307] as [number, number], mean: 0, rms: 0.8 / Math.sqrt(3), deviation: 0.8 / Math.sqrt(3) },
  { time: [2, 2.5, 4], values: [-1, -0.5, 1], range: undefined, mean: 0, rms: Math.sqrt(1 / 3), deviation: Math.sqrt(1 / 3) },
])('integrates affine wide and control axes through both boundaries', async ({ time, values, range, mean, rms, deviation }) => {
  const data = trace(time, values);
  for (const [signal, unit] of [['v(out)', 'V'], ['v(diff,ref)', 'V'], ['i(V1)', 'A']] as const) {
    const options = { ...args, signal, ...(range ? { timeRangeS: range } : {}) };
    const direct = tranMetrics(data, options);
    expect(direct).toMatchObject({ signalStatistics: { mean: expect.closeTo(mean, 12), rms: expect.closeTo(rms, 12), standardDeviation: expect.closeTo(deviation, 12), unit } });
    const response = await executeTool('spice_tran_metrics', { request, ...options }, { simulate: async () => data });
    expect(response.structuredContent).toEqual(direct);
  }
});

it('weights nonuniform wide-axis segments and scaled signals correctly', async () => {
  for (const amplitude of [1, 1e200, 1e-200]) {
    const data = trace([-1e308, -5e307, 1e308], [0, 2 * amplitude, 0]);
    const direct = tranMetrics(data, args);
    expect('signalStatistics' in direct).toBe(true);
    if (!('signalStatistics' in direct) || !direct.signalStatistics) throw new Error('expected statistics');
    const s = direct.signalStatistics;
    expect(s.mean / amplitude).toBeCloseTo(1, 12);
    expect(s.rms / amplitude).toBeCloseTo(Math.sqrt(4 / 3), 12);
    expect(s.standardDeviation! / amplitude).toBeCloseTo(1 / Math.sqrt(3), 12);
    const response = await executeTool('spice_tran_metrics', { request, ...args }, { simulate: async () => data });
    expect(response.structuredContent).toEqual(direct);
  }
});

it('returns structured errors for malformed and unrepresentable traces', async () => {
  for (const data of [trace([-1e308, 0, 0], [1, 1, 1]), trace([-1e308, 1e308], [-1e308, 1e308])]) {
    expect(tranMetrics(data, args)).toMatchObject({ error: { code: 'INVALID_DATA' } });
    const response = await executeTool('spice_tran_metrics', { request, ...args }, { simulate: async () => data });
    expect(response.structuredContent).toMatchObject({ error: { code: 'INVALID_DATA' } });
  }
});
