import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { executeTool, MCP_TOOLS } from './server.js';
import { runCorners } from './corners.js';

const part = (type: string, name: string, p: string, n: string, params: Record<string, unknown>) =>
  ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.0015 };
const request = (type: string) => {
  const pulse = { waveform: 'pulse', v1: 0, v2: type === 'V' ? 1 : 0.001, delay: 0.001, rise: 0.0001, fall: 0.0001, width: 0.001, period: 0.004 };
  return { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['out'], components: [
    part(type, 'Drive', type === 'V' ? 'out' : '0', type === 'V' ? '0' : 'out', pulse),
    part('R', 'RLoad', 'out', '0', { resistance: 1000 }),
  ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.008 }] } } } as SimulationRequestV1;
};

describe('partial native PULSE corners', () => {
  it.each(['V', 'I'])('matches explicit %s transient requests for timing and single-level overrides', async type => {
    const native = request(type);
    const variants: Record<string, number>[] = [{ width: 0.002 }, { rise: 0.0004, fall: 0.0005 }, { v2: type === 'V' ? 2 : 0.002 }];
    const args = { request: native, measurement, corners: variants.map((v, i) => ({ name: `c${i}`, pulseSources: { dRiVe: v } })) };
    const before = structuredClone(args);
    const schema = MCP_TOOLS.find(t => t.name === 'spice_corners')!.inputSchema;
    const validate = new AjvJsonSchemaValidator().getValidator(schema);
    expect(validate(args).valid).toBe(true);
    expect(validate({ ...args, corners: [{ name: 'empty', pulseSources: { Drive: {} } }] }).valid).toBe(false);
    const seen: SimulationRequestV1[] = [];
    const result = await runCorners(args, native, 'spice-ts', async (changed, measurements) => {
      seen.push(changed);
      return executeTool('spice_measure', { request: changed, measurements });
    }, () => {});
    expect(result.corners.map(c => c.status)).toEqual(['complete', 'complete', 'complete']);
    expect(args).toEqual(before);
    const nominal = (await simulateProtocolV1(native)).analyses[0];
    if (nominal.type !== 'tran') throw new Error('transient required');
    let maxV = 0, maxI = 0;
    for (const [i, variant] of variants.entries()) {
      const explicit = structuredClone(native);
      if (explicit.input.format !== 'spice-ts') throw new Error('native required');
      const target = explicit.input.document.circuit.components[0];
      target.params = { ...target.params, ...variant };
      expect(seen[i]).toEqual(explicit);
      const a = (await simulateProtocolV1(seen[i])).analyses[0];
      const b = (await simulateProtocolV1(explicit)).analyses[0];
      if (a.type !== 'tran' || b.type !== 'tran') throw new Error('transient required');
      expect(a.timeS).toEqual(b.timeS);
      for (const [actual, expected, unit] of [
        ...Object.keys(b.voltagesV).map(k => [a.voltagesV[k], b.voltagesV[k], 'V'] as const),
        ...Object.keys(b.currentsA).map(k => [a.currentsA[k], b.currentsA[k], 'A'] as const),
      ]) {
        expect(actual.length).toBe(expected.length);
        actual.forEach((v, j) => { const delta = Math.abs(v - expected[j]); if (unit === 'V') maxV = Math.max(maxV, delta); else maxI = Math.max(maxI, delta); expect(delta).toBeLessThanOrEqual(1e-12); });
      }
      expect(a.voltagesV.out.some((v, j) => Math.abs(v - nominal.voltagesV.out[j]) > 1e-8)).toBe(true);
    }
    console.info(`partial ${type}: max voltage delta ${maxV} V, max current delta ${maxI} A`);
  });
  it('isolates malformed partial overrides and invalid targets from valid siblings', async () => {
    const native = request('V');
    const bad: unknown[] = [{ Drive: {} }, { Drive: { extra: 1 } }, { Missing: { width: 0.001 } },
      { RLoad: { width: 0.001 } }, { Drive: { width: 0.001 }, DRIVE: { rise: 0.001 } },
      ...['v1', 'v2'].flatMap(k => [NaN, Infinity, -Infinity, 'bad'].map(v => ({ Drive: { [k]: v } }))),
      ...['delay', 'rise', 'fall', 'width', 'period'].flatMap(k => [-1, NaN, Infinity].map(v => ({ Drive: { [k]: v } })))];
    const corners = [...bad.map((pulseSources, i) => ({ name: `bad${i}`, pulseSources })), { name: 'good', pulseSources: { drive: { width: 0.002 } } }];
    const result = await executeTool('spice_corners', { request: native, measurement, corners });
    const entries = (result.structuredContent as { corners: { status: string; error?: { code: string } }[] }).corners;
    expect(entries.slice(0, bad.length).every(e => e.status === 'failed' && e.error?.code === 'INVALID_REQUEST')).toBe(true);
    expect(entries.at(-1)?.status).toBe('complete');
    const duplicate = structuredClone(native);
    if (duplicate.input.format !== 'spice-ts') throw new Error('native required');
    duplicate.input.document.circuit.components.push({ ...duplicate.input.document.circuit.components[0], name: 'drive' });
    const nonpulse = structuredClone(native);
    if (nonpulse.input.format !== 'spice-ts') throw new Error('native required');
    nonpulse.input.document.circuit.components[0].params = { waveform: 'dc', dc: 1 };
    for (const input of [duplicate, nonpulse]) {
      const response = await executeTool('spice_corners', { request: input, measurement, corners: [{ name: 'bad', pulseSources: { drive: { width: 0.002 } } }, { name: 'good' }] });
      const entries = (response.structuredContent as { corners: { status: string; error?: { code: string } }[] }).corners;
      expect(entries[0]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
      if (input === nonpulse) expect(entries[1].status).toBe('complete');
    }
    for (const input of [{ apiVersion: '1', input: { format: 'spice', source: '* test\nV1 out 0 1\nR1 out 0 1k\n.tran 1u 1m\n.end' } }, { apiVersion: '1', input: { format: 'circuit-json', circuit: [] } }]) {
      const response = await runCorners({ measurement, corners: [{ name: 'bad', pulseSources: { drive: { width: 1 } } }] }, input as SimulationRequestV1, input.input.format as 'spice' | 'circuit-json', async () => { throw new Error('unexpected'); }, () => {});
      expect(response).toMatchObject({ corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }] });
    }
  });
});
