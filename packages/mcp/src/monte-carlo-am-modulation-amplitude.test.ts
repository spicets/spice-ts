import { describe, expect, it } from 'vitest';
import { DEFAULT_MCP_LIMITS, executeTool as execute } from './server.js';
import { monteCarloProperties, runMonteCarlo } from './monte-carlo.js';

const executeTool = (name: Parameters<typeof execute>[0], args: Parameters<typeof execute>[1]) => execute(name, args, { limits: { ...DEFAULT_MCP_LIMITS, maxSerializedResultBytes: 16 * 1024 * 1024, maxWallTimeMs: 180000 } });
const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
    component(type, `${type}1`, type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'am', offset: 0.1, carrierAmplitude: 2, modulationAmplitude: 0.4, modulationFrequency: 30, carrierFrequency: 130, delay: 0.0005, modulationPhase: 25, carrierPhase: 40, dc: 0.1 }),
    component('V', 'Vsense', 'in', 'out', { dc: 0 }),
    component('R', 'R1', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.000000022, stopTime: 0.0021 }],
} }, outputs: [type === 'V' ? 'v(in)' : 'i(Vsense)'] });
const options = (type = 'V') => ({ request: request(type), runs: 3, seed: 123, tolerances: [{ element: `${type}1`, quantity: 'amModulationAmplitude', sigma: 0, distribution: 'uniform' }], measurements: [{ kind: 'at', signal: type === 'V' ? 'v(in)' : 'i(Vsense)', analysis: 0, at: 0.002 }] });

describe('AM modulation amplitude Monte Carlo', () => {
  it('accepts a native AM source through the public tool', async () => {
    const result = await executeTool('spice_monte_carlo', options());
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  });
  it('advertises the quantity', () => {
    expect(monteCarloProperties.tolerances.items.properties.quantity.enum).toContain('amModulationAmplitude');
  });
  it.each(['V', 'I'])('zero sigma matches spice_measure for %s', async type => {
    const args = options(type);
    const result = await executeTool('spice_monte_carlo', args);
    const direct = await executeTool('spice_measure', { request: args.request, measurements: args.measurements });
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(direct.isError, JSON.stringify(direct.structuredContent)).not.toBe(true);
    const values = (direct.structuredContent as { measurements: { value: number }[] }).measurements;
    const stats = (result.structuredContent as { statistics: { mean: number; min: number; max: number }[] }).statistics;
    for (let i = 0; i < values.length; i++) {
      expect(stats[i].min).toBe(values[i].value); expect(stats[i].max).toBe(values[i].value);
      expect(stats[i].mean).toBeCloseTo(values[i].value, 14);
    }
  });
  it.each(['V', 'I'].flatMap(type => ['uniform', 'gaussian'].map(distribution => [type, distribution])))('checks individual %s %s samples against the AM equation', async (type, distribution) => {
    const base = options(type);
    const args = { ...base, runs: 8, tolerances: [{ ...base.tolerances[0], element: `${type.toLowerCase()}1`, sigma: 0.1, distribution }] };
    const before = structuredClone(args);
    const result = await executeTool('spice_monte_carlo', args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(JSON.stringify(await executeTool('spice_monte_carlo', args))).toBe(JSON.stringify(result));
    let count = 0; let maxError = 0; const amplitudes = new Set<number>();
    const replay = await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('native input required');
      const copy = structuredClone(changed) as typeof args.request;
      const params = copy.input.document.circuit.components[0].params;
      const amplitude = params.modulationAmplitude as number;
      amplitudes.add(amplitude);
      params.modulationAmplitude = 0.4;
      expect(copy).toEqual(before.request);
      const response = await executeTool('spice_measure', { request: changed, measurements: list });
      expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
      const measured = (response.structuredContent as { measurements: { value: number }[] }).measurements;
      const t = 0.002 - 0.0005;
      const expected = 0.1 + (2 + amplitude * Math.sin(2 * Math.PI * 30 * t + 25 * Math.PI / 180)) * Math.sin(2 * Math.PI * 130 * t + 40 * Math.PI / 180);
      // I1 injects current from ground into in; Vsense measures in -> out -> resistor.
      const actual = measured[0].value;
      const error = Math.abs(actual - expected);
      process.stdout.write(`AM ${type} ${distribution} sample=${count} expected=${expected} actual=${actual} absError=${error}\n`);
      maxError = Math.max(maxError, error); count++;
      expect(error).toBeLessThanOrEqual(type === 'V' ? 1e-8 : 1e-10);
      return response;
    }, () => {});
    expect(count).toBe(8); expect(amplitudes.size).toBe(8); expect(replay).toEqual(result.structuredContent);
    expect(args).toEqual(before);
    process.stdout.write(`AM ${type} ${distribution} maxAbsError=${maxError}\n`);
  }, 180000);
  it('preserves absent optional fields and samples the default amplitude of one', async () => {
    const args = options();
    const params = args.request.input.document.circuit.components[0].params;
    for (const key of ['modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc']) delete params[key];
    const before = structuredClone(args.request);
    let calls = 0;
    await runMonteCarlo(args, args.request as Parameters<typeof runMonteCarlo>[1], async (changed, list) => {
      if (changed.input.format !== 'spice-ts') throw new Error('native input required');
      const copy = structuredClone(changed) as typeof args.request;
      expect(copy.input.document.circuit.components[0].params.modulationAmplitude).toBe(1);
      delete copy.input.document.circuit.components[0].params.modulationAmplitude;
      expect(copy).toEqual(before); calls++;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(calls).toBe(args.runs); expect(args.request).toEqual(before);
  });
  it('rejects invalid targets and fields before running any simulation', async () => {
    const base = options();
    const cases: unknown[] = [];
    for (const field of ['offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase', 'dc']) {
      for (const value of [NaN, Infinity, -Infinity, 'bad', null]) {
        const req = request(); req.input.document.circuit.components[0].params[field] = value;
        cases.push({ ...base, request: req });
      }
    }
    for (const value of [0, -1]) { const req = request(); req.input.document.circuit.components[0].params.modulationAmplitude = value; cases.push({ ...base, request: req }); }
    for (const field of ['offset', 'carrierAmplitude']) { const req = request(); delete req.input.document.circuit.components[0].params[field]; cases.push({ ...base, request: req }); }
    const wrongWave = request(); wrongWave.input.document.circuit.components[0].params.waveform = 'sin'; cases.push({ ...base, request: wrongWave });
    const wrongType = request(); wrongType.input.document.circuit.components[0].type = 'I'; cases.push({ ...base, request: wrongType });
    const ambiguous = request(); ambiguous.input.document.circuit.components.push({ ...ambiguous.input.document.circuit.components[0], name: 'v1' }); cases.push({ ...base, request: ambiguous });
    cases.push({ ...base, request: { apiVersion: '1', input: { format: 'spice', source: '* test\n.end' } } });
    for (const element of ['R1', 'Vmissing']) cases.push({ ...base, tolerances: [{ ...base.tolerances[0], element }] });
    cases.push({ ...base, tolerances: [base.tolerances[0], { ...base.tolerances[0], element: 'v1' }] });
    for (const sigma of [-1, 0.5, NaN, Infinity, 'bad']) cases.push({ ...base, tolerances: [{ ...base.tolerances[0], sigma }] });
    for (const seed of [-1, 1.5, 4294967296, NaN, Infinity, 'bad']) cases.push({ ...base, seed });
    for (const args of cases) {
      let called = false;
      await expect(runMonteCarlo(args, (args as typeof base).request as Parameters<typeof runMonteCarlo>[1], async () => { called = true; throw new Error('unexpected simulation'); }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
      expect(called).toBe(false);
      expect(await executeTool('spice_monte_carlo', args as typeof base), JSON.stringify(args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });
});
