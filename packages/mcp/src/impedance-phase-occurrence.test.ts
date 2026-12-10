import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { describe, expect, it } from 'vitest';
import { executeTool, MCP_TOOLS } from './server.js';
import { impedanceProperties } from './impedance.js';
import { impedanceArgs, impedanceReport } from './impedance.js';

const port = { positive: 'in', negative: '0' };
const trace = (frequencies: number[], phases: (number | null)[], levels: number[], occurrence?: number, direction: 'rising' | 'falling' | 'either' = 'either', variation: 'lin' | 'dec' | 'oct' = 'lin') => impedanceReport({
  frequencyHz: frequencies,
  positive: phases.map(phase => ({ magnitude: phase === null ? 0 : 1, phaseDegrees: phase ?? 0 })),
  negative: phases.map(() => ({ magnitude: 0, phaseDegrees: 0 })),
}, impedanceArgs({ port, sweep: { variation, points: frequencies.length, startFreq: Math.min(...frequencies), stopFreq: Math.max(...frequencies) }, phaseLevelsDeg: levels, phaseCrossingDirection: direction, ...(occurrence === undefined ? {} : { phaseCrossingOccurrence: occurrence }) }));

describe('phase crossing occurrence', () => {
  it('selects the second of three crossings', () => {
    expect(trace([10, 20, 30, 40], [-30, 30, -30, 30], [0], 2).phaseCrossings![0].frequencyHz).toBeCloseTo(25, 12);
  });
});

describe('phase occurrence spectrum behavior', () => {
  it.each(['lin', 'dec', 'oct'] as const)('independently interpolates three %s crossings', variation => {
    const f = [10, 40, 160, 640];
    const expected = variation === 'lin' ? [25, 100, 400] : [20, 80, 320];
    for (const n of [1, 2, 3]) {
      const actual = trace(f, [-30, 30, -30, 30], [0], n, 'either', variation).phaseCrossings![0].frequencyHz!;
      expect(Math.abs(actual / expected[n - 1] - 1)).toBeLessThan(1e-12);
    }
    expect(trace(f, [-30, 30, -30, 30], [0], 4, 'either', variation).phaseCrossings).toEqual([{ phaseDeg: 0, frequencyHz: null }]);
  });
  it('filters direction before independently counting multiple levels and preserves default output', () => {
    const f = [10, 20, 30, 40]; const p = [-30, 30, -30, 30];
    const crossings = trace(f, p, [0, 15, 90, 0], 2, 'rising').phaseCrossings!;
    expect(crossings.map(c => c.phaseDeg)).toEqual([0, 15, 90, 0]);
    expect(Math.abs(crossings[0].frequencyHz! / 35 - 1)).toBeLessThan(1e-12);
    expect(Math.abs(crossings[1].frequencyHz! / 37.5 - 1)).toBeLessThan(1e-12);
    expect(crossings[2].frequencyHz).toBeNull();
    expect(crossings[3]).toEqual(crossings[0]);
    expect(trace(f, p, [0], 1, 'falling').phaseCrossings![0].frequencyHz).toBeCloseTo(25, 12);
    expect(trace(f, p, [0], 2, 'falling').phaseCrossings![0].frequencyHz).toBeNull();
    expect(trace(f, p, [0, 15])).toEqual(trace(f, p, [0, 15], 1));
    expect(trace([...f].reverse(), p, [0], 2, 'rising').phaseCrossings![0].frequencyHz).toBeCloseTo(15, 12);
  });
  it('deduplicates exact endpoints and flat runs without changing first plateau semantics', () => {
    const f = [1, 2, 3, 4, 5, 6, 7, 8]; const p = [-30, 0, 0, -30, 0, 30, 0, -30];
    const get = (n: number, d: 'rising' | 'falling' | 'either' = 'either') => trace(f, p, [0], n, d).phaseCrossings![0].frequencyHz;
    expect([1, 2, 3, 4].map(n => get(n))).toEqual([2, 5, 7, null]);
    expect([1, 2, 3].map(n => get(n, 'rising'))).toEqual([2, 5, null]);
    expect([1, 2, 3].map(n => get(n, 'falling'))).toEqual([2, 7, null]);
    expect(trace([1, 2, 3], [0, 0, 0], [0], 2).phaseCrossings![0].frequencyHz).toBeNull();
    expect(trace([1, 2, 3], [0, 0, 0], [0], 1, 'rising').phaseCrossings![0].frequencyHz).toBeNull();
    expect(trace([1, 2, 3], [-30, 0, 30], [0], 2, 'rising').phaseCrossings![0].frequencyHz).toBeNull();
  });
  it('unwraps through both boundaries and breaks continuity on zero impedance', () => {
    expect(trace([10, 20, 30, 40], [170, -170, 170, -170], [180], 2).phaseCrossings![0].frequencyHz).toBeCloseTo(25, 12);
    expect(trace([10, 20, 30, 40], [-170, 170, -170, 170], [-180], 3).phaseCrossings![0].frequencyHz).toBeCloseTo(35, 12);
    expect(trace([10, 20, 30, 40, 50], [-30, 30, null, -30, 30], [0], 2).phaseCrossings![0].frequencyHz).toBeCloseTo(45, 12);
    expect(trace([10, 20, 30], [-30, null, 30], [0], 1).phaseCrossings).toEqual([{ phaseDeg: 0, frequencyHz: null, reason: 'undefined_phase' }]);
    expect(trace([10, 20, 30, 40], [0, null, 0, 30], [0], 2).phaseCrossings![0].frequencyHz).toBe(30);
  });
});

const tool = MCP_TOOLS.find(t => t.name === 'spice_impedance')!;
const valid = (schema: object, value: unknown) => new AjvJsonSchemaValidator().getValidator(schema)(value).valid;
const request = { apiVersion: '1', input: { format: 'spice', source: '* resistor\nR1 in 0 100\n.ac dec 10 10 1000\n.end' } };

describe('phase occurrence public API', () => {
  it.each([0, -1, 1.5, NaN, Infinity, -Infinity, 1001, null, '2'])('rejects invalid occurrence %s with schema-consistent structured errors', async occurrence => {
    const args = { request, port, phaseLevelsDeg: [0], phaseCrossingOccurrence: occurrence };
    expect(valid(tool.inputSchema, args)).toBe(false);
    const response = await executeTool('spice_impedance', args);
    expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation', retryable: false } } });
    expect(valid(tool.outputSchema!, response.structuredContent)).toBe(true);
  });
  it('requires levels at runtime and accepts the upper bound', async () => {
    expect(impedanceArgs({ port, phaseLevelsDeg: [0], phaseCrossingOccurrence: 1000 }).phaseCrossingOccurrence).toBe(1000);
    expect(impedanceProperties.phaseCrossingOccurrence).toMatchObject({ type: 'integer', minimum: 1, maximum: 1000 });
    const args = { request, port, phaseCrossingOccurrence: 1 };
    expect(valid(tool.inputSchema, args)).toBe(false);
    const response = await executeTool('spice_impedance', args);
    expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation', retryable: false } } });
    expect(valid(tool.outputSchema!, response.structuredContent)).toBe(true);
  });
  it('accepts a valid selector through the public tool', async () => {
    const args = { request, port, phaseLevelsDeg: [0], phaseCrossingOccurrence: 2 };
    expect(valid(tool.inputSchema, args)).toBe(true);
    const response = await executeTool('spice_impedance', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(valid(tool.outputSchema!, response.structuredContent)).toBe(true);
    expect(response.structuredContent).toMatchObject({ phaseCrossings: [{ phaseDeg: 0, frequencyHz: null }] });
  });
});
