import { describe, expect, it } from 'vitest';
import { executeTool } from './server.js';

const ports = (a: string, b: string) => [{ name: 'p', net: a }, { name: 'n', net: b }];
const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', circuit: { components: [
  { type: 'V', id: 'V1', name: 'V1', ports: ports('in', '0'), params: { waveform: 'dc', dc: 10 } },
  { type: 'R', id: 'R1', name: 'R1', ports: ports('in', 'out'), params: { resistance: 1000 } },
  { type: 'R', id: 'R2', name: 'R2', ports: ports('out', '0'), params: { resistance: 1000 } },
], nets: ['in', 'out'] }, analyses: [{ type: 'op' }], models: [], subcircuits: [] } } };
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0 };

describe('native numeric parameter paths', () => {
  it('rejects a Monte Carlo path overwritten by a source sweep but permits a disjoint path', async () => {
    const swept = { ...request, input: { ...request.input, document: { ...request.input.document, sourceSweep: { source: 'V1', values: [10, 20] } } } };
    const run = (element: string) => executeTool('spice_monte_carlo', { request: swept, runs: 2, seed: 1, tolerances: [{ element, quantity: 'path', sigma: 0.1, distribution: 'uniform' }], measurements: [{ ...measurement, step: 0 }] });
    const conflict = await run('v1/params/dc');
    expect(conflict).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    const distinct = await run('r2/params/resistance');
    expect(distinct.isError, JSON.stringify(distinct.structuredContent)).not.toBe(true);
    expect(distinct).toMatchObject({ structuredContent: { statistics: [{ count: 2 }] } });
  });
  it('reports an empty legacy component name as a validation error even with paths present', async () => {
    const result = await executeTool('spice_corners', { request, measurement, corners: [{ name: 'invalid', paths: {}, components: { '': 1000 } }] });
    expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST', phase: 'validation' } }] } });
  });
  it('rejects source aliases while permitting an unrelated override', async () => {
    const result = await executeTool('spice_corners', { request, measurement, corners: [
      { name: 'overlap', paths: { 'v1/params/dc': 8 }, sources: { V1: 9 } },
      { name: 'distinct', paths: { 'r2/params/resistance': 3000 }, sources: { V1: 8 } },
    ] });
    expect(result.structuredContent).toMatchObject({ corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST', phase: 'validation' } },
      { status: 'complete', value: expect.closeTo(6, 8) },
    ] });
  });
  it('rejects an AC phase alias and allows a different source field', async () => {
    const ac = structuredClone(request);
    ac.input.document.circuit.components[0].params = { waveform: 'ac', dc: 10, magnitude: 1, phase: 0 } as typeof ac.input.document.circuit.components[0]['params'];
    const result = await executeTool('spice_corners', { request: ac, measurement, corners: [
      { name: 'overlap', paths: { 'v1/params/phase': 20 }, acSources: { V1: { magnitude: 2, phaseDegrees: 30 } } },
      { name: 'distinct', paths: { 'v1/params/dc': 8 }, acSources: { V1: { magnitude: 2, phaseDegrees: 30 } } },
    ] });
    expect(result.structuredContent).toMatchObject({ corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST', phase: 'validation' } },
      { status: 'complete', value: expect.closeTo(4, 8) },
    ] });
  });
  it('rejects overlapping legacy component overrides but permits distinct targets', async () => {
    const result = await executeTool('spice_corners', { request, measurement, corners: [
      { name: 'overlap', paths: { 'r2/params/resistance': 3000 }, components: { R2: 4000 } },
      { name: 'distinct', paths: { 'r2/params/resistance': 3000 }, components: { R1: 2000 } },
    ] });
    expect(result.structuredContent).toMatchObject({ corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST', phase: 'validation' } },
      { status: 'complete', value: expect.closeTo(6, 8) },
    ] });
  });
  it('accepts the same resistor path through all three public tools', async () => {
    const before = structuredClone(request);
    const optimization = await executeTool('spice_optimize', { request, parameters: [{ kind: 'path', name: 'r2/params/resistance', min: 1000, max: 9000 }], objective: measurement, target: 7.5, tolerance: 0.001 });
    expect(optimization.isError, JSON.stringify(optimization.structuredContent)).not.toBe(true);
    expect((optimization.structuredContent as { achievedValue: number }).achievedValue).toBeCloseTo(7.5, 3);
    const optimized = optimization.structuredContent as { bestParams: Record<string, number>; achievedValue: number };
    const replay = structuredClone(request);
    replay.input.document.circuit.components[2].params.resistance = optimized.bestParams['r2/params/resistance'];
    const measured = await executeTool('spice_measure', { request: replay, measurements: [measurement] });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    expect((measured.structuredContent as { measurements: { value: number }[] }).measurements[0].value).toBeCloseTo(optimized.achievedValue, 12);
    const corners = await executeTool('spice_corners', { request, corners: [{ name: 'test', paths: { 'r2/params/resistance': 3000 } }], measurement });
    expect(corners.isError, JSON.stringify(corners.structuredContent)).not.toBe(true);
    expect((corners.structuredContent as { corners: { value: number }[] }).corners[0].value).toBeCloseTo(7.5, 8);
    const mc = await executeTool('spice_monte_carlo', { request, runs: 2, seed: 1, tolerances: [{ element: 'r2/params/resistance', quantity: 'path', sigma: 0.01, distribution: 'uniform' }], measurements: [measurement] });
    expect(mc.isError, JSON.stringify(mc.structuredContent)).not.toBe(true);
    expect(request).toEqual(before);
  }, 120000);
});
