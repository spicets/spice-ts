import { expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool } from './server.js';
import { runCorners } from './corners.js';
import { runMonteCarlo } from './monte-carlo.js';
import { runOptimize } from './optimize.js';

const ports = (a: string, b: string) => [{ name: 'p', net: a }, { name: 'n', net: b }];
const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', circuit: { components: [
  { type: 'V', id: 'V1', name: 'V1', ports: ports('in', '0'), params: { waveform: 'dc', dc: 10 } },
  { type: 'R', id: 'R1', name: 'R1', ports: ports('in', 'out'), params: { resistance: 1000 } },
  { type: 'R', id: 'R2', name: 'R2', ports: ports('out', '0'), params: { resistance: 1000 } },
], nets: ['in', 'out'] }, analyses: [{ type: 'op' }], models: [], subcircuits: [] } } };
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0 };

it('replays every deterministic Monte Carlo sample and summary using manual native edits', async () => {
  const args = { runs: 5, seed: 123, tolerances: [{ element: 'r2/params/resistance', quantity: 'path', sigma: 0.1, distribution: 'uniform' }], measurements: [measurement] };
  const before = structuredClone(request);
  let state = args.seed;
  const values: number[] = [];
  const result = await runMonteCarlo(args, request as unknown as SimulationRequestV1, async (changed, measurements) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const random = (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
    const resistance = 1000 * (1 + 0.1 * (Math.sqrt(3) * (2 * random - 1)));
    const manual = structuredClone(request);
    manual.input.document.circuit.components[2].params.resistance = resistance;
    expect(changed).toEqual(manual);
    const replay = await executeTool('spice_measure', { request: manual, measurements });
    expect(replay.isError, JSON.stringify(replay.structuredContent)).not.toBe(true);
    values.push((replay.structuredContent as { measurements: { value: number }[] }).measurements[0].value);
    return replay;
  }, () => {});
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const percentile = (p: number) => { const x = p * (values.length - 1), i = Math.floor(x); return sorted[i] + (sorted[Math.ceil(x)] - sorted[i]) * (x - i); };
  const expected = { mean, std: Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / 4), min: sorted[0], max: sorted[4], p5: percentile(0.05), p95: percentile(0.95) };
  expect(result.statistics[0]).toMatchObject({ count: 5, unit: 'V' });
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) expect(Math.abs(result.statistics[0][key] - expected[key])).toBeLessThanOrEqual(1e-12);
  expect(await executeTool('spice_monte_carlo', { ...args, request })).toMatchObject({ structuredContent: result });
  expect(request).toEqual(before);
}, 120000);

it('rejects invalid paths before any simulation', async () => {
  const paths = ['R2/params/missing', 'R2/params/resistance/x', 'R2/params/__proto__/x', 'R2/params/constructor', 'R2/ports/0', 'V1/params/phase', 'R2/params/Resistance', 'missing/params/resistance'];
  let calls = 0;
  const result = await runCorners({ measurement, corners: paths.map((path, i) => ({ name: String(i), paths: { [path]: 2 } })) }, request as unknown as SimulationRequestV1, 'spice-ts', async () => { calls++; throw Error('unexpected'); }, () => {});
  for (const corner of result.corners) expect(corner).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
  for (const path of paths) {
    await expect(runOptimize({ parameters: [{ kind: 'path', name: path, min: 1, max: 2 }], objective: measurement, target: 1 }, request as unknown as SimulationRequestV1, async () => { calls++; throw Error('unexpected'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(runMonteCarlo({ runs: 1, seed: 1, tolerances: [{ element: path, quantity: 'path', sigma: 0.1, distribution: 'uniform' }], measurements: [measurement] }, request as unknown as SimulationRequestV1, async () => { calls++; throw Error('unexpected'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  }
  expect(calls).toBe(0);
  const duplicate = structuredClone(request);
  duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[2], name: 'r2' });
  const response = await executeTool('spice_optimize', { request: duplicate, parameters: [{ kind: 'path', name: 'R2/params/resistance', min: 1, max: 2 }], objective: measurement, target: 1 });
  expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
});
