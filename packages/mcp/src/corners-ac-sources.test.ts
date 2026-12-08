import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';
import { runCorners } from './corners.js';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';

const component = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request = (type = 'V') => ({ apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [],
  circuit: { nets: ['in', 'out'], components: [
    component(type, 'Drive', type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'in', { waveform: 'ac', dc: 0, magnitude: 1, phase: 0 }),
    component('R', 'R1', 'in', 'out', { resistance: 1000 }),
    component('C', 'C1', 'out', '0', { capacitance: 1e-6 }),
    ...(type === 'I' ? [component('R', 'R2', 'in', '0', { resistance: 1000 })] : []),
  ] }, analyses: [{ type: 'ac', variation: 'lin', points: 2, startFreq: 100, stopFreq: 200 }],
} } });
const measurements = ['mag(v(out))', 'phase(v(out))'].map((signal, i) => ({ id: String(i), measurement: { kind: 'at', signal, analysis: 0, at: 100 } }));
const validator = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_corners')!.inputSchema);

describe('native AC source corners', () => {
  it.each(['V', 'I'])('scales and rotates %s excitation without mutating the request', async type => {
    const req = request(type);
    const args = { request: req, measurements, corners: [
      { name: 'base', acSources: { dRiVe: { magnitude: 1, phaseDegrees: 0 } } },
      { name: 'scaled', acSources: { DRIVE: { magnitude: 2, phaseDegrees: 90 } } },
    ] };
    const before = structuredClone(args);
    expect(validator(args).valid).toBe(true);
    let runs = 0;
    const result = await runCorners(args, req as SimulationRequestV1, 'spice-ts', async (changed, list) => {
      runs++;
      return executeTool('spice_measure', { request: changed, measurements: list });
    }, () => {});
    const entries = result.corners as { status: string; measurements: { value: number }[] }[];
    expect(entries.map(c => c.status)).toEqual(['complete', 'complete']);
    expect(entries[0].measurements[0].value).toBeGreaterThan(0);
    expect(entries[1].measurements[0].value / entries[0].measurements[0].value).toBeCloseTo(2, 9);
    const delta = entries[1].measurements[1].value - entries[0].measurements[1].value;
    expect(((delta + 180) % 360 + 360) % 360 - 180).toBeCloseTo(90, 8);
    expect(runs).toBe(2);
    const handler = await executeTool('spice_corners', args);
    expect(handler.structuredContent).toEqual(result);
    expect(args).toEqual(before);
  });
});
