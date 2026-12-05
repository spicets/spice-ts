import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { measureResult, measurementListSchema } from './measure.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { createMcpServer } from './index.js';

const trace = (timeS: number[], values: number[]) => ({ status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS, voltagesV: { out: values }, currentsA: { v1: values } }] });
const item = { kind: 'crestFactor', signal: 'v(out)', analysis: 0 };
const scalar = (result: ReturnType<typeof measureResult>['measurements'][number]) => {
  if (!('value' in result)) throw new Error(JSON.stringify(result));
  expect(result.unit).toBe('1');
  return result.value;
};
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 + 1e-10 * Math.abs(expected));
const source = '* crest factor PWL\n.param rval=1000\nV1 out 0 PWL(0 0 1m 2 2m -1 3m 0)\nR1 out 0 {rval}\n.tran 10u 3m\n.end';
const request = { apiVersion: '1', input: { format: 'spice', source } };

describe('transient crest factor', () => {
  it('matches exact PWL oracles including clipping, signed offsets and redundant samples', () => {
    const cases: [number[], number[], number, object?][] = [
      [[0, 1], [4, 4], 1], [[0, 1], [0, 2], Math.sqrt(3)],
      [[0, 1], [0, -2], Math.sqrt(3)], [[0, 1, 2], [-2, 2, -2], Math.sqrt(3)],
      [[0, 1], [1, 3], 3 / Math.sqrt(13 / 3)],
      [[0, 4], [0, 4], 3 / Math.sqrt(13 / 3), { from: 1, to: 3 }],
      [[0, 0.1, 0.7, 1], [0, 0.2, 1.4, 2], Math.sqrt(3)],
    ];
    let maxError = 0;
    for (const [x, y, expected, extra] of cases) {
      const actual = scalar(measureResult(trace(x, y), [{ ...item, ...extra }]).measurements[0]);
      near(actual, expected); maxError = Math.max(maxError, Math.abs(actual - expected));
    }
    const base = trace([0, 1, 2], [-2, 2, -2]);
    const differential = { ...base, analyses: [{ ...base.analyses[0], voltagesV: { out: [1, 5, 1], ref: [3, 3, 3] } }] };
    near(scalar(measureResult(differential, [{ ...item, signal: 'v(out,ref)' }]).measurements[0]), Math.sqrt(3));
    console.info('crest exact oracle receipt', JSON.stringify({ cases: cases.length, maxError }));
  });

  it.each([1e-200, 1e200])('is scale invariant at %s for voltage and current', scale => {
    const input = trace([0, 1, 2], [-scale, scale, -scale]);
    for (const signal of ['v(out)', 'i(v1)', 'v(0,out)']) near(scalar(measureResult(input, [{ ...item, signal }]).measurements[0]), Math.sqrt(3));
  });

  it('handles extreme durations without losing a narrow pulse', () => {
    const value = scalar(measureResult(trace([0, Number.MIN_VALUE, 1], [1, 0, 0]), [item]).measurements[0]);
    near(value / (Math.sqrt(3) / Math.sqrt(Number.MIN_VALUE)), 1);
    expect(measureResult(trace([0, Number.MIN_VALUE, 1e308], [1, 0, 0]), [item]).measurements[0]).toMatchObject({ error: { code: 'NON_FINITE_RESULT' } });
    near(scalar(measureResult(trace([-1e308, 1e308], [0, 2]), [{ ...item, from: -5e307, to: 5e307 }]).measurements[0]), 1.5 / Math.sqrt(13 / 12));
  });

  it('handles steps, errors, nonfinite data and immutable inputs', () => {
    const base = trace([0, 1], [0, 2]);
    const a = base.analyses[0];
    const stepped = { ...base, analyses: [0, 1].map(index => ({ ...a, step: { index, parameter: 'r', value: index } })) };
    expect(measureResult(stepped, [item, { ...item, step: 1 }, { ...item, step: 2 }]).measurements).toMatchObject([{ error: { code: 'AMBIGUOUS_ANALYSIS' } }, { unit: '1' }, { error: { code: 'UNKNOWN_STEP' } }]);
    for (const [input, spec, code] of [
      [trace([0, 1], [0, 0]), item, 'INVALID_MEASUREMENT'],
      [base, { ...item, from: 0.5, to: 0.5 }, 'INVALID_MEASUREMENT'],
      [trace([0, 1], [0, NaN]), item, 'NON_FINITE_RESULT'],
      [trace([0, Infinity], [0, 1]), item, 'NON_FINITE_RESULT'],
      [base, { ...item, signal: 'v(missing)' }, 'UNKNOWN_SIGNAL'],
      [base, { ...item, at: 0 }, 'INVALID_MEASUREMENT'],
    ] as const) expect(measureResult(input, [spec]).measurements[0]).toMatchObject({ error: { code } });
    const dc = { status: 'complete' as const, analyses: [{ type: 'dc' as const, analysisIndex: 0, axis: { name: 'v1', unit: 'V' as const, values: [0, 1] }, voltagesV: { out: [1, 2] }, currentsA: {} }] };
    expect(measureResult(dc, [item]).measurements[0]).toMatchObject({ error: { code: 'INVALID_MEASUREMENT' } });
    Object.freeze(a.timeS); Object.freeze(a.voltagesV.out); Object.freeze(a.voltagesV); Object.freeze(a.currentsA); Object.freeze(a); Object.freeze(base.analyses); Object.freeze(base); Object.freeze(item);
    expect(measureResult(base, [item])).toEqual(measureResult(base, [item]));
  });

  it('agrees with an independent sampled PWL integral through public tools and MCP transport', async () => {
    const schema = MCP_TOOLS.find(t => t.name === 'spice_measure')!;
    expect(measurementListSchema.items.properties.kind.enum).toContain('crestFactor');
    const validate = new AjvJsonSchemaValidator().getValidator(schema.inputSchema);
    expect(validate({ request, measurements: [item] }).valid).toBe(true);
    for (const extra of [{ at: 0 }, { value: 1 }, { edge: 'rising' }, { occurrence: 1 }]) expect(validate({ request, measurements: [{ ...item, ...extra }] }).valid).toBe(false);
    const simulation = await executeTool('spice_simulate', { request });
    const analysis = (simulation.structuredContent as unknown as SimulationResultV1).analyses[0];
    if (analysis.type !== 'tran') throw new Error('Expected transient');
    const samples = analysis.voltagesV.out;
    let area = 0;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1]; const b = samples[i];
      area += (analysis.timeS[i] - analysis.timeS[i - 1]) * (a * a + a * b + b * b) / 3;
    }
    const expected = Math.max(...samples.map(Math.abs)) / Math.sqrt(area / (analysis.timeS.at(-1)! - analysis.timeS[0]));
    const response = await executeTool('spice_measure', { request, measurements: [item] });
    expect(response.isError).not.toBe(true);
    const measured = (response.structuredContent as { measurements: { value: number; unit: string }[] }).measurements[0];
    const maxError = Math.abs(measured.value - expected);
    expect(maxError).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(expected));
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'crest-test', version: '1' });
    try {
      await server.connect(st); await client.connect(ct);
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_measure')!;
      expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)({ request, measurements: [item] }).valid).toBe(true);
      const transported = await client.callTool({ name: 'spice_measure', arguments: { request, measurements: [item] } });
      expect(transported.isError).not.toBe(true);
      expect(transported.structuredContent).toEqual(response.structuredContent);
    } finally { await client.close(); await server.close(); }
    console.info('crest PWL receipt', JSON.stringify({ samples: samples.length, expected, actual: measured.value, maxError, transport: 'in-memory MCP' }));
  }, 60000);

  it('accepts crestFactor as a real optimization objective', async () => {
    const result = await executeTool('spice_optimize', { request, parameters: [{ name: 'rval', min: 500, max: 2000 }], objective: item, target: 1.5, tolerance: 1, maxEvaluations: 2 });
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ converged: true, achievedValue: expect.any(Number) });
  }, 60000);
});
