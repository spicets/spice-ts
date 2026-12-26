import { expect, it } from 'vitest';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { tranMetrics } from './tran-metrics.js';
import { executeTool } from './server.js';

const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\n.tran 1 2\n.end' } };
const args = { signal: 'v(out)', analysis: 0, statisticsOnly: true, includeSignalStatistics: true, includeStandardDeviation: true };
const trace = (timeS: number[], out: number[]): SimulationResultV1 => ({ status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS, voltagesV: { out }, currentsA: {} }] });

it('preserves constant statistics across an overflowing duration at both public boundaries', async () => {
  const data = trace([-1e308, 0, 1e308], [1, 1, 1]);
  const expected = { mean: 1, rms: 1, peakToPeak: 0, standardDeviation: 0, unit: 'V' };
  expect(tranMetrics(data, args)).toEqual({ signalStatistics: expected });
  const response = await executeTool('spice_tran_metrics', { request, ...args }, { simulate: async () => data });
  expect(response.structuredContent).toEqual({ signalStatistics: expected });
});
