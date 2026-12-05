import { describe, expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { optimizeProperties, runOptimize } from './optimize.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 130, modulationIndex: 1.2, signalFrequency: 30, delay: 0.0005, signalPhase: 25, carrierPhase: 40, dc: 0.25 };
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'I' ? '0' : 'drive', type === 'I' ? 'out' : '0', { ...waveform }),
    ...(type === 'V' ? [component('R', 'RLoad', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RGround', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.000001, stopTime: 0.002 }],
} } });
const objective = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const options = (type = 'V') => {
  const expectedAmplitude = type === 'V' ? 3 : 0.003;
  const t = objective.at - waveform.delay;
  const factor = Math.sin(2 * Math.PI * waveform.carrierFrequency * t + waveform.carrierPhase * Math.PI / 180 + waveform.modulationIndex * Math.sin(2 * Math.PI * waveform.signalFrequency * t + waveform.signalPhase * Math.PI / 180));
  return { request: request(type), parameters: [{ kind: 'sffm-source', name: 'dRiVe', min: 0, max: type === 'V' ? 10 : 0.01 }], objective, target: expectedAmplitude * factor * (type === 'V' ? 0.5 : 1000), tolerance: 1e-6, maxEvaluations: 40 };
};
type Result = { bestParams: Record<string, number>; achievedValue: number; evaluations: number };

describe('native SFFM amplitude optimization', () => {
  it.each(['V', 'I'])('bounds transient work for the %s optimization fixture', async type => {
    const response = await executeTool('spice_simulate', { request: request(type) });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const analysis = (response.structuredContent as { analyses: { type: string; timeS: number[] }[] }).analyses[0];
    expect(analysis.type).toBe('tran');
    process.stdout.write(`amplitude ${type}: transientPoints=${analysis.timeS.length}\n`);
    expect(analysis.timeS.length).toBeLessThanOrEqual(1500);
  });
  it.each(['V', 'I'])('optimizes %s against the analytic waveform and replays', async type => {
    const args = options(type);
    const before = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    const expectedAmplitude = type === 'V' ? 3 : 0.003;
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(1e-5);
    expect(Math.abs(result.bestParams.dRiVe - expectedAmplitude)).toBeLessThanOrEqual(1e-5);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect((await executeTool('spice_optimize', args)).structuredContent).toEqual(response.structuredContent);
    expect(args).toEqual(before);
    const replay = structuredClone(args.request);
    replay.input.document.circuit.components[0].params.amplitude = result.bestParams.dRiVe;
    const measured = await executeTool('spice_measure', { request: replay, measurements: [objective] });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    const actual = (measured.structuredContent as { measurements: { value: number }[] }).measurements[0].value;
    expect(actual).toBe(result.achievedValue);
    process.stdout.write(`SFFM ${type}: expectedAmplitude=${expectedAmplitude} actualAmplitude=${result.bestParams.dRiVe} expectedMeasurement=${args.target} actualMeasurement=${actual} residual=${Math.abs(actual - args.target)} evaluations=${result.evaluations}\n`);
  }, 120000);

  it('advertises the kind and changes only amplitude, including omitted defaults', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('sffm-source');
    expect(MCP_TOOLS.find(t => t.name === 'spice_optimize')?.inputSchema.properties?.parameters).toEqual(optimizeProperties.parameters);
    for (const omitted of [false, true]) {
      const args = options();
      if (omitted) args.request.input.document.circuit.components[0].params = { waveform: 'sffm', offset: 0, amplitude: 1 };
      const before = structuredClone(args.request);
      const seen: number[] = [];
      await runOptimize({ ...args, maxEvaluations: 2 }, args.request as unknown as SimulationRequestV1, async changed => {
        if (changed.input.format !== 'spice-ts') throw new Error('Expected native input');
        const copy = structuredClone(changed);
        if (copy.input.format !== 'spice-ts') throw new Error('Expected native input');
        const params = copy.input.document.circuit.components[0].params;
        seen.push(Number(params.amplitude));
        params.amplitude = 1;
        expect(copy).toEqual(before);
        return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
      }, () => {});
      expect(seen).toEqual([0, 10]);
      expect(args.request).toEqual(before);
    }
  });

  it('rejects invalid requests before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: -1, max: 10 }, { min: NaN, max: 10 }, { min: 0, max: Infinity }, { min: 0, max: 0 }])
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'DRIVE' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'drive' }); },
      ...[{ waveform: 'dc', dc: 1 }, { waveform: 'sffm' }, { ...waveform, offset: NaN }, { ...waveform, amplitude: -1 }, { ...waveform, amplitude: Infinity },
        ...[{ carrierFrequency: 0 }, { carrierFrequency: Infinity }, { signalFrequency: -1 }, { modulationIndex: -1 }, { delay: -1 }, { signalPhase: NaN }, { carrierPhase: Infinity }, { dc: NaN }, { extra: 1 }].map(extra => ({ ...waveform, ...extra }))].map(params =>
        (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params = params; }),
    ]) { const r = request(); mutate(r); cases.push({ args: base, request: r }); }
    cases.push({ args: base, request: { apiVersion: '1', input: { format: 'spice', source: '.end' } } });
    for (const entry of cases) {
      let executions = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(executions).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });
});