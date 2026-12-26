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

it('retains the maximum finite constant across nonuniform wide segments', () => {
  const data = trace([-1.7e308, -1.2e308, 2e307], [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE]);
  expect(tranMetrics(data, args)).toEqual({ signalStatistics: { mean: Number.MAX_VALUE, rms: Number.MAX_VALUE, peakToPeak: 0, standardDeviation: 0, unit: 'V' } });
});

it('interpolates a large affine signal at both clipped endpoints', () => {
  const data = trace([-1e308, 1e308], [-1e308, 1e308]);
  const result = tranMetrics(data, { ...args, timeRangeS: [-1e307, 1e307] });
  expect('signalStatistics' in result && result.signalStatistics).toBeTruthy();
  if (!('signalStatistics' in result) || !result.signalStatistics) throw new Error('expected statistics');
  const s = result.signalStatistics;
  expect(s.mean / 1e307).toBeCloseTo(0, 14);
  expect(s.peakToPeak / 1e307).toBeCloseTo(2, 14);
  expect(s.rms / 1e307).toBeCloseTo(1 / Math.sqrt(3), 14);
  expect(s.standardDeviation! / 1e307).toBeCloseTo(1 / Math.sqrt(3), 14);
});

it('interpolates large reference amplitudes at clipped endpoints', () => {
  const data = trace([-1e308, 1e308], [0, 1]);
  if (data.analyses[0].type !== 'tran') throw new Error('expected transient');
  data.analyses[0].voltagesV.ref = [-1e308, 1e308];
  const options = { signal: 'v(out)', referenceSignal: 'v(ref)', timeRangeS: [-1e307, 1e307] as [number, number], settlingBandPercent: 99 };
  const result = tranMetrics(data, options);
  expect(result).toHaveProperty('correlation');
  if (!('correlation' in result) || !result.correlation) throw new Error('expected correlation');
  expect(result.correlation.coefficient).toBeCloseTo(1, 14);
  expect(result.correlation.covariance / 1e305).toBeCloseTo(5 / 3, 12);
});

it('returns structured errors for malformed and unrepresentable traces', async () => {
  for (const data of [trace([-1e308, 0, 0], [1, 1, 1]), trace([-1e308, 1e308], [-1e308, 1e308])]) {
    expect(tranMetrics(data, args)).toMatchObject({ error: { code: 'INVALID_DATA' } });
    const response = await executeTool('spice_tran_metrics', { request, ...args }, { simulate: async () => data });
    expect(response.structuredContent).toMatchObject({ error: { code: 'INVALID_DATA' } });
  }
});
