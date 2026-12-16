import { expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { runCorners } from './corners.js';
import { executeTool } from './server.js';
import { runOptimize } from './optimize.js';
import { runMonteCarlo } from './monte-carlo.js';
import { simulateProtocolV1 } from '@spice-ts/core';

const part = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) => ({ type, id: name, name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const base = (components: object[], analyses: object[], models: object[] = []) => ({ apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models, subcircuits: [], circuit: { nets: ['out', 'supply', 'gate'], components }, analyses } } });
const tran = [{ type: 'tran', timestep: 0.00005, stopTime: 0.004 }];
const op = [{ type: 'op' }];
const spot = (at = 0) => ({ kind: 'at', signal: 'v(out)', analysis: 0, at });
const load = part('R', 'R1', 'out', '0', { resistance: 1000 });
const fixtures = [
  { name: 'SIN phase', request: base([part('V', 'V1', 'out', '0', { waveform: 'sin', offset: 0, amplitude: 1, frequency: 100, phase: 20 }), load], tran), path: 'v1/params/phase', index: 0, field: 'phase', value: 30, measurement: spot(0.001) },
  { name: 'current DC', request: base([part('I', 'I1', '0', 'out', { waveform: 'dc', dc: 0.001 }), load], op), path: 'i1/params/dc', index: 0, field: 'dc', value: 0.002, measurement: spot() },
  { name: 'PWL repeat', request: base([part('V', 'V1', 'out', '0', { waveform: 'pwl', points: [{ time: 0, value: 0 }, { time: 0.001, value: 1 }, { time: 0.002, value: 0 }], repeat: 0.001 }), load], tran), path: 'v1/params/repeat', index: 0, field: 'repeat', value: 0, measurement: spot(0.003) },
  { name: 'resistor', request: base([part('V', 'V1', 'out', '0', { dc: 1 }), load], op), path: 'r1/params/resistance', index: 1, field: 'resistance', value: 2000, measurement: spot() },
  { name: 'JFET AREA', request: base([part('V', 'Vd', 'supply', '0', { dc: 3 }), part('R', 'R1', 'supply', 'out', { resistance: 100 }), part('V', 'Vg', 'gate', '0', { dc: -1 }), { type: 'J', id: 'J1', name: 'J1', model: 'JM', ports: [{ name: 'source', net: '0' }, { name: 'drain', net: 'out' }, { name: 'gate', net: 'gate' }], params: { AREA: 1 } }], op, [{ name: 'JM', type: 'NJF', params: { VTO: -2, BETA: 0.001 } }]), path: 'j1/params/AREA', index: 3, field: 'AREA', value: 2, measurement: spot() },
];

it.each(fixtures)('replays $name corners from manually edited native requests', async ({ request, path, index, field, value, measurement }) => {
  const before = structuredClone(request);
  const manual = structuredClone(request);
  (manual.input.document.circuit.components[index] as { params: Record<string, unknown> }).params[field] = value;
  const direct = await executeTool('spice_measure', { request: manual, measurements: [measurement] });
  expect(direct.isError, JSON.stringify(direct.structuredContent)).not.toBe(true);
  const result = await runCorners({ measurement, corners: [{ name: 'test', paths: { [path]: value } }] }, request as unknown as SimulationRequestV1, 'spice-ts', async (changed, measurements) => {
    expect(changed).toEqual(manual);
    return executeTool('spice_measure', { request: changed, measurements });
  }, () => {});
  const expected = (direct.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
  expect(result.corners[0]).toMatchObject({ status: 'complete', value: expected });
  expect(request).toEqual(before);
}, 120000);

it.each(fixtures)('replays $name optimizer and every Monte Carlo draw', async ({ request, path, index, field, measurement, name }) => {
  const before = structuredClone(request);
  const component = request.input.document.circuit.components[index] as { params: Record<string, number> };
  const nominal = component.params[field];
  const samples: number[] = [];
  const draws: number[] = [];
  let maxError = 0;
  const replay = async (changed: SimulationRequestV1, measurements: unknown) => {
    if (changed.input.format !== 'spice-ts') throw Error('native input required');
    const drawn = changed.input.document.circuit.components[index].params![field] as number;
    draws.push(drawn);
    const manual = structuredClone(request);
    (manual.input.document.circuit.components[index] as { params: Record<string, number> }).params[field] = drawn;
    expect(changed).toEqual(manual);
    const raw = await simulateProtocolV1(manual as unknown as SimulationRequestV1);
    expect(raw.analyses.length).toBeGreaterThan(0);
    const measured = await executeTool('spice_measure', { request: manual, measurements });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    const actual = await executeTool('spice_measure', { request: changed, measurements });
    const value = (measured.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
    const observed = (actual.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
    maxError = Math.max(maxError, Math.abs(value - observed));
    samples.push(value);
    return measured;
  };
  const direct = await executeTool('spice_measure', { request, measurements: [measurement] });
  const target = (direct.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
  const opt = { request, parameters: [{ kind: 'path', name: path, min: nominal * 0.9, max: nominal * 1.1 }], objective: measurement, target, tolerance: 0.00001, maxEvaluations: 40 };
  const optimization = await runOptimize(opt, request as unknown as SimulationRequestV1, replay, () => {}) as { bestParams: Record<string, number>; achievedValue: number };
  expect(optimization.bestParams[path]).toBeGreaterThanOrEqual(opt.parameters[0].min);
  expect(optimization.bestParams[path]).toBeLessThanOrEqual(opt.parameters[0].max);
  expect(optimization.achievedValue).toBeCloseTo(target, 4);
  expect((await executeTool('spice_optimize', opt)).structuredContent).toEqual(optimization);
  samples.length = 0;
  draws.length = 0;
  const args = { request, runs: 4, seed: 123, tolerances: [{ element: path, quantity: 'path', sigma: 0.01, distribution: 'uniform' }], measurements: [measurement] };
  const publicResult = await executeTool('spice_monte_carlo', args);
  expect(publicResult.isError, JSON.stringify(publicResult.structuredContent)).not.toBe(true);
  expect(await executeTool('spice_monte_carlo', args)).toEqual(publicResult);
  const result = await runMonteCarlo(args, request as unknown as SimulationRequestV1, replay, () => {});
  expect(result).toEqual(publicResult.structuredContent);
  expect(samples).toHaveLength(args.runs);
  let state = args.seed;
  const expectedDraws = Array.from({ length: args.runs }, () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const random = (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
    return nominal * (1 + 0.01 * Math.sqrt(3) * (2 * random - 1));
  });
  expect(draws).toEqual(expectedDraws);
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const percentile = (p: number) => { const x = p * (samples.length - 1), i = Math.floor(x); return sorted[i] + (sorted[Math.ceil(x)] - sorted[i]) * (x - i); };
  const expected = { mean, std: Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / (samples.length - 1)), min: sorted[0], max: sorted[3], p5: percentile(0.05), p95: percentile(0.95) };
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) expect(Math.abs(result.statistics[0][key] - expected[key])).toBeLessThanOrEqual(1e-12);
  expect(request).toEqual(before);
  console.info(`numeric path ${name}: samples=${samples.length} replayMaxError=${maxError} optimizerResidual=${Math.abs(optimization.achievedValue - target)}`);
}, 120000);

it('replays a numeric PWL point array entry without changing other fields', async () => {
  const request = structuredClone(fixtures[2].request);
  const manual = structuredClone(request);
  const params = (manual.input.document.circuit.components[0] as { params: { points: { time: number; value: number }[] } }).params;
  params.points[1].value = 2;
  const measurement = spot(0.001);
  const direct = await executeTool('spice_measure', { request: manual, measurements: [measurement] });
  expect(direct.isError, JSON.stringify(direct.structuredContent)).not.toBe(true);
  const result = await runCorners({ measurement, corners: [{ name: 'array', paths: { 'v1/params/points/1/value': 2 } }] }, request as unknown as SimulationRequestV1, 'spice-ts', async (changed, measurements) => {
    expect(changed).toEqual(manual);
    return executeTool('spice_measure', { request: changed, measurements });
  }, () => {});
  expect(result.corners[0]).toMatchObject({ status: 'complete', value: (direct.structuredContent as { measurements: { value: number }[] }).measurements[0].value });
}, 120000);
