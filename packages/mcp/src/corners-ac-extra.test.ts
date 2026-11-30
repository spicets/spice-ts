import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { DEFAULT_MCP_LIMITS, executeTool, MCP_TOOLS } from './server.js';
import { runCorners } from './corners.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) => ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = () => ({ apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in'], components: [component('V', 'Drive', 'in', '0', { dc: 3 }), component('R', 'R1', 'in', '0', { resistance: 1000 })] }, analyses: [{ type: 'ac', variation: 'lin', points: 2, startFreq: 100, stopFreq: 200 }] } } });
const measurement = { kind: 'at', signal: 'mag(v(in))', analysis: 0, at: 100 };
const validator = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_corners')!.inputSchema);

describe('AC corner validation', () => {
  it('isolates malformed maps and targets, and accepts zero amplitude', async () => {
    const req = request();
    const good = { magnitude: 1, phaseDegrees: 0 };
    const bad: unknown[] = [null, [], { missing: good }, { R1: good }, { Drive: good, DRIVE: good },
      { Drive: {} }, { Drive: { magnitude: 1 } }, { Drive: { magnitude: 1, phaseDegrees: 0, extra: 1 } },
      ...[-1, NaN, Infinity, -Infinity, '1'].map(magnitude => ({ Drive: { magnitude, phaseDegrees: 0 } })),
      ...[NaN, Infinity, -Infinity, '0'].map(phaseDegrees => ({ Drive: { magnitude: 1, phaseDegrees } })), { 'bad name': good }];
    const args = { request: req, measurement, corners: [...bad.map((acSources, i) => ({ name: `bad${i}`, acSources })), { name: 'zero', acSources: { Drive: { magnitude: 0, phaseDegrees: 90 } } }] };
    const result = await executeTool('spice_corners', args);
    const entries = result.structuredContent!.corners as unknown[];
    for (let i = 0; i < bad.length; i++) expect(entries[i], `case ${i}`).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
    expect(entries[bad.length]).toMatchObject({ status: 'complete', value: 0 });
    for (const acSources of [null, [], { Drive: {} }, { Drive: { magnitude: -1, phaseDegrees: 0 } }, { Drive: { ...good, extra: 1 } }]) {
      expect(validator({ request: req, measurement, corners: [{ name: 'bad', acSources }] }).valid).toBe(false);
    }
  });
  it('rejects ambiguous names and non-native formats without converting them', async () => {
    const req = request();
    req.input.document.circuit.components.push(component('V', 'drive', 'unused', '0', { waveform: 'ac', dc: 0 }));
    const acSources = { Drive: { magnitude: 1, phaseDegrees: 0 } };
    const ambiguous = await executeTool('spice_corners', { request: req, measurement, corners: [{ name: 'bad', acSources }] });
    expect(ambiguous).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] } });
    const text = { apiVersion: '1', input: { format: 'spice', source: '* ac\nV1 in 0 AC 1\nR1 in 0 1k\n.ac lin 2 100 200\n.end' } };
    const circuit = { apiVersion: '1', input: { format: 'circuit-json', circuit: [] } };
    for (const [requestValue, format] of [[text, 'spice'], [circuit, 'circuit-json']] as const) {
      const before = structuredClone(requestValue);
      let runs = 0;
      const result = await runCorners({ request: requestValue, measurement, corners: [{ name: 'bad', acSources }] }, requestValue as SimulationRequestV1, format, async () => { runs++; throw new Error('must not run'); }, () => {});
      expect(result).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST', message: expect.stringContaining('native spice-ts') } }] });
      expect(runs).toBe(0);
      expect(requestValue).toEqual(before);
    }
  });
  it('rejects time-varying waveform replacement and enforces existing result quotas', async () => {
    const req = request();
    req.input.document.circuit.components[0].params = { waveform: 'sin', offset: 0, amplitude: 1, frequency: 100 };
    const args = { request: req, measurement, corners: [{ name: 'bad', acSources: { Drive: { magnitude: 1, phaseDegrees: 0 } } }, { name: 'good' }] };
    const before = structuredClone(args);
    const result = await executeTool('spice_corners', args);
    expect(result).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'complete' }] } });
    expect(args).toEqual(before);
    const quota = await executeTool('spice_corners', { request: request(), measurement, corners: [{ name: 'zero', acSources: { Drive: { magnitude: 0, phaseDegrees: 0 } } }] }, { limits: { ...DEFAULT_MCP_LIMITS, maxSerializedResultBytes: 50 } });
    expect(quota).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
  });
  it('preserves DC overrides when adding AC excitation to a DC source', async () => {
    const req = request();
    const args = { request: req, measurement, corners: [{ name: 'both', sources: { drive: 4 }, acSources: { DRIVE: { magnitude: 2, phaseDegrees: 0 } } }] };
    let observed: SimulationRequestV1 | undefined;
    const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      observed = changed;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    expect(result.corners[0]).toMatchObject({ status: 'complete', value: 2 });
    expect(observed?.input.format === 'spice-ts' && observed.input.document.circuit.components[0].params).toMatchObject({ waveform: 'ac', dc: 4, magnitude: 2, phase: 0 });
    expect(req.input.document.circuit.components[0].params).toEqual({ dc: 3 });
  });
});
