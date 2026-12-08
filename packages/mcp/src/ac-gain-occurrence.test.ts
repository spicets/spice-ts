import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { acMetrics, acMetricsArgs, acMetricsProperties } from './ac-metrics.js';
import { executeTool, MCP_TOOLS } from './server.js';

type Direction = 'ascending' | 'descending' | 'either';
const sweep = (gains: number[]): SimulationResultV1 => ({ status: 'complete', analyses: [{
  type: 'ac', analysisIndex: 0, frequencyHz: gains.map((_, i) => 10 ** i), currentPhasors: {},
  voltagePhasors: {
    out: gains.map(db => ({ magnitude: 2 * 10 ** (db / 20), phaseDegrees: 0 })),
    neg: gains.map(() => ({ magnitude: 1, phaseDegrees: 0 })),
    plus: gains.map(db => ({ magnitude: 2 * 10 ** (db / 20) + 1, phaseDegrees: 0 })),
    in: gains.map(() => ({ magnitude: 2, phaseDegrees: 0 })),
  },
}] });
const query = (trace: SimulationResultV1, occurrence: number, direction: Direction = 'either', targets = [0], output = 'out') =>
  acMetrics(trace, { output, input: 'in', gainCrossingsDb: targets, gainCrossingDirection: direction, gainCrossingOccurrence: occurrence }).gainCrossings!;
const close = (actual: number | null, expected: number) => expect(Math.abs(actual! / expected - 1)).toBeLessThan(1e-12);
const missing = (targetDb: number) => ({ targetDb, frequencyHz: null });
const request = { apiVersion: '1', input: { format: 'spice', source: '* synthetic\nV1 out 0 AC 1\n.ac dec 1 1 1e6\n.end' } };
const base = { request, output: 'out', input: 'in' };

describe('AC gain crossing occurrence', () => {
  it('accepts a second occurrence with gain targets', () => {
    expect(acMetricsArgs({ output: 'out', gainCrossingsDb: [0], gainCrossingOccurrence: 2 })).toMatchObject({ gainCrossingOccurrence: 2 });
  });
  it('selects independent directional crossings at analytic log-frequency locations', () => {
    const trace = sweep([-20, 20, -20, 20, -20, 20, -20]);
    for (const n of [1, 2, 3]) {
      for (const [direction, exponent] of [['ascending', 2 * n - 1.5], ['descending', 2 * n - 0.5], ['either', n - 0.5]] as const) {
        const [zero, ten] = query(trace, n, direction, [0, 10]);
        close(zero.frequencyHz, 10 ** exponent);
        const ascending = direction === 'ascending' || (direction === 'either' && n % 2 === 1);
        close(ten.frequencyHz, 10 ** (exponent + (ascending ? 0.25 : -0.25)));
      }
    }
    expect(query(trace, 4, 'ascending')[0]).toEqual(missing(0));
    const args = { output: 'out', input: 'in', gainCrossingsDb: [0] };
    expect(acMetrics(trace, { ...args, gainCrossingOccurrence: 1 })).toEqual(acMetrics(trace, args));
    for (const n of [1, 2, 3]) close(query(trace, n, 'either', [0], 'v(plus,neg)')[0].frequencyHz, 10 ** (n - 0.5));
  });
  it('deduplicates shared endpoints but not plateau ends', () => {
    const trace = sweep([-20, 0, -20, 20]);
    close(query(trace, 1)[0].frequencyHz, 10);
    close(query(trace, 2)[0].frequencyHz, 10 ** 2.5);
    expect(query(trace, 3)[0]).toEqual(missing(0));
    const plateau = sweep([-20, 0, 0, 20]);
    close(query(plateau, 1)[0].frequencyHz, 10);
    close(query(plateau, 2)[0].frequencyHz, 100);
    expect(query(sweep([0, 0, 0]), 1)[0]).toEqual(missing(0));
  });
  it('counts zero-gain endpoints without interpolating or double counting', () => {
    const trace = sweep([-20, 0, -20, 0, -20]);
    const a = trace.analyses[0];
    if (a.type !== 'ac') throw new Error('expected AC');
    a.voltagePhasors.out[0].magnitude = 0;
    a.voltagePhasors.out[2].magnitude = 0;
    a.voltagePhasors.out[4].magnitude = 0;
    close(query(trace, 1)[0].frequencyHz, 10);
    close(query(trace, 2)[0].frequencyHz, 1000);
    expect(query(trace, 3)[0]).toEqual(missing(0));
    expect(query(trace, 1, 'either', [-10])[0]).toEqual(missing(-10));
    a.voltagePhasors.out[2].magnitude = NaN;
    expect(() => query(trace, 1)).toThrow();
  });
  it('validates selectors in the exported schema and returns structured errors', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_ac_metrics')!;
    const ajv = new AjvJsonSchemaValidator();
    const input = ajv.getValidator(tool.inputSchema);
    const output = ajv.getValidator(tool.outputSchema!);
    expect(acMetricsProperties.gainCrossingOccurrence).toMatchObject({ type: 'integer', minimum: 1, maximum: 1000 });
    expect(input({ ...base, gainCrossingsDb: [0], gainCrossingOccurrence: 1000 }).valid).toBe(true);
    for (const value of [0, -1, 1.5, NaN, Infinity, 1001, '2', null]) {
      expect(input({ ...base, gainCrossingsDb: [0], gainCrossingOccurrence: value }).valid).toBe(false);
      const result = await executeTool(tool.name, { ...base, gainCrossingsDb: [0], gainCrossingOccurrence: value });
      expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', details: { reason: 'INVALID_GAIN_CROSSING_OCCURRENCE' } } } });
      expect(output(result.structuredContent).valid).toBe(true);
    }
    expect(input({ ...base, gainCrossingOccurrence: 1 }).valid).toBe(false);
    const result = await executeTool(tool.name, { ...base, gainCrossingOccurrence: 1 });
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', details: { reason: 'INVALID_GAIN_CROSSING_OCCURRENCE' } } } });
    expect(output(result.structuredContent).valid).toBe(true);
    expect(() => acMetrics(sweep([0, 1]), { output: 'out', gainCrossingOccurrence: 2 })).toThrow();
  });
  it('selects later crossings through the public tool', async () => {
    const simulate = async () => sweep([-20, 20, -20, 20]);
    const result = await executeTool('spice_ac_metrics', { ...base, gainCrossingsDb: [0], gainCrossingDirection: 'either', gainCrossingOccurrence: 3 }, { simulate });
    expect(result.isError).not.toBe(true);
    close((result.structuredContent as { gainCrossings: { frequencyHz: number | null }[] }).gainCrossings[0].frequencyHz, 10 ** 2.5);
  });
});
