import { describe, expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { optimizeProperties, runOptimize } from './optimize.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const waveform = { waveform: 'sffm', offset: 0, amplitude: 1, carrierFrequency: 40, modulationIndex: 0.4, signalFrequency: 30, delay: 0.0005, signalPhase: -25, carrierPhase: -40, dc: 0.25 };
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out', 'drive'], components: [
    component(type, 'Drive', type === 'I' ? '0' : 'drive', type === 'I' ? 'out' : '0', { ...waveform, amplitude: type === 'V' ? 1 : 0.001 }),
    ...(type === 'V' ? [component('R', 'RLoad', 'drive', 'out', { resistance: 1000 })] : []),
    component('R', 'RGround', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.0000001, stopTime: 0.002 }],
} } });
const sample = (t: number, frequency: number, amplitude: number) => {
  const elapsed = Math.max(0, t - waveform.delay);
  return amplitude * Math.sin(2 * Math.PI * waveform.carrierFrequency * elapsed + waveform.carrierPhase * Math.PI / 180 + waveform.modulationIndex * Math.sin(2 * Math.PI * frequency * elapsed + waveform.signalPhase * Math.PI / 180));
};
// At 2 ms, both sine arguments stay inside (-pi/2, pi/2) for 30..70 Hz.
// Index 0.4 is below carrierFrequency / signalFrequency throughout the interval,
// so ngspice's modulation-index clamp does not change this analytic objective.
const objective = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.002 };
const options = (type = 'V') => ({ request: request(type), parameters: [{ kind: 'sffm-signal-frequency', name: 'dRiVe', min: 30, max: 70 }], objective,
  target: sample(objective.at, 53, type === 'V' ? 1 : 0.001) * (type === 'V' ? 0.5 : 1000), tolerance: 1e-6, maxEvaluations: 40 });
type Result = { bestParams: Record<string, number>; achievedValue: number; evaluations: number; converged: boolean };

describe('native SFFM signal frequency optimization', () => {
  it.each(['V', 'I'])('bounds transient work for the %s optimization fixture', async type => {
    const response = await executeTool('spice_simulate', { request: request(type) });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const analysis = (response.structuredContent as { analyses: { type: string; timeS: number[] }[] }).analyses[0];
    expect(analysis.type).toBe('tran');
    process.stdout.write(`signal-frequency ${type}: transientPoints=${analysis.timeS.length}\n`);
    expect(analysis.timeS.length).toBeLessThanOrEqual(5000);
  });
  it.each(['V', 'I'])('recovers %s frequency and agrees with analytic samples', async type => {
    const args = options(type);
    const before = structuredClone(args);
    const response = await executeTool('spice_optimize', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const result = response.structuredContent as unknown as Result;
    expect(result.converged).toBe(true);
    expect(Math.abs(result.achievedValue - args.target)).toBeLessThanOrEqual(args.tolerance);
    expect(Math.abs(result.bestParams.dRiVe - 53)).toBeLessThanOrEqual(0.53);
    expect(result.evaluations).toBeLessThanOrEqual(40);
    expect(args).toEqual(before);
    const replay = structuredClone(args.request);
    replay.input.document.circuit.components[0].params.signalFrequency = result.bestParams.dRiVe;
    const times = Array.from({ length: 10 }, (_, i) => 0.001 + i * 0.0001);
    const measurements = times.map(at => ({ ...objective, at }));
    const measured = await executeTool('spice_measure', { request: replay, measurements });
    expect(measured.isError, JSON.stringify(measured.structuredContent)).not.toBe(true);
    const values = (measured.structuredContent as { measurements: { value: number }[] }).measurements;
    const scale = type === 'V' ? 0.5 : 1000;
    const errors = values.map((value, i) => Math.abs(value.value / scale - sample(times[i], result.bestParams.dRiVe, type === 'V' ? 1 : 0.001)));
    const maxError = Math.max(...errors);
    expect(values).toHaveLength(times.length);
    expect(maxError).toBeLessThanOrEqual(type === 'V' ? 1e-8 : 1e-10);
    process.stdout.write(`SFFM ${type}: expectedFrequency=53 actualFrequency=${result.bestParams.dRiVe} expectedObjective=${args.target} actualObjective=${result.achievedValue} residual=${Math.abs(result.achievedValue - args.target)} samples=${times.length} maxAnalyticError=${maxError} evaluations=${result.evaluations}\n`);
  }, 120000);

  it('advertises the kind and changes only signalFrequency, including absent defaults', async () => {
    expect(optimizeProperties.parameters.items.properties.kind.enum).toContain('sffm-signal-frequency');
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
        seen.push(Number(params.signalFrequency));
        if (omitted) delete params.signalFrequency; else params.signalFrequency = waveform.signalFrequency;
        expect(copy).toEqual(before);
        return { content: [], structuredContent: { measurements: [{ value: 100 }] } };
      }, () => {});
      expect(seen).toEqual([30, 70]);
      expect(args.request).toEqual(before);
    }
  });

  it('rejects invalid bounds and targets before simulation', async () => {
    const base = options();
    const cases: { args: unknown; request: unknown }[] = [];
    for (const bounds of [{ min: 0, max: 10 }, { min: -1, max: 10 }, { min: NaN, max: 10 }, { min: 1, max: Infinity }, { min: 1, max: 1 }])
      cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], ...bounds }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [{ ...base.parameters[0], name: 'missing' }] }, request: base.request });
    cases.push({ args: { ...base, parameters: [base.parameters[0], { ...base.parameters[0], name: 'DRIVE' }] }, request: base.request });
    for (const mutate of [
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].type = 'R'; },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components.push({ ...r.input.document.circuit.components[0], name: 'drive' }); },
      (r: ReturnType<typeof request>) => { r.input.document.circuit.components[0].params = { waveform: 'dc', dc: 1 }; },
    ]) { const r = request(); mutate(r); cases.push({ args: base, request: r }); }
    for (const entry of cases) {
      let executions = 0;
      await expect(runOptimize(entry.args, entry.request as SimulationRequestV1, async () => { executions++; return { content: [] }; }, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', retryable: false });
      expect(executions).toBe(0);
      expect(await executeTool('spice_optimize', { ...base, ...(entry.args as object), request: entry.request })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
    }
  });
});
