import { describe, expect, it } from 'vitest';
import { compareSignals } from './compare.js';
import { executeTool, MCP_TOOLS } from './server.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const reference = { x: [0, 2], signals: { out: [0, 2] } };
const actual = { x: [0, 2], signals: { out: [0, 0] } };
const resolve = () => { throw new Error('unexpected job'); };
const base = { reference, actual, signals: ['out'], includeRmsError: true };

describe('spice_compare window', () => {
  it('clips an analytic ramp and inserts both endpoints', () => {
    expect(compareSignals({ ...base, window: { start: 0.5, end: 1.5 } }, resolve, 100)).toMatchObject({
      overlap: [0.5, 1.5], pointsCompared: 2, comparisons: [{ maxAbsError: 1.5, xAtWorstError: 1.5, rmsAbsError: expect.closeTo(Math.sqrt(13 / 12), 12) }],
    });
  });

  it('preserves endpoint contributions when the interpolation weight underflows', () => {
    const reference = { x: [0, 1e308], signals: { out: [0, 1e308] } };
    const actual = { x: [0, 1e308], signals: { out: [0, 0] } };
    expect(compareSignals({ reference, actual, signals: ['out'], window: { start: 1e-16, end: 2e-16 } }, resolve, 100))
      .toMatchObject({ pass: false, comparisons: [{ maxAbsError: 2e-16, xAtWorstError: 2e-16 }] });
  });

  it('preserves endpoint contributions when the interpolation weight is subnormal', () => {
    const reference = { x: [0, 1e308], signals: { out: [0, 1e308] } };
    const actual = { x: [0, 1e308], signals: { out: [0, 0] } };
    const result = compareSignals({ reference, actual, signals: ['out'], window: { start: 1e-14, end: 2e-14 } }, resolve, 100);
    expect(result.comparisons?.[0].maxAbsError! / 2e-14).toBeCloseTo(1, 14);
  });

  it('preserves right endpoint contributions when the weight rounds to one', () => {
    const reference = { x: [-1e308, 0], signals: { out: [1e308, 0] } };
    const actual = { x: [-1e308, 0], signals: { out: [0, 0] } };
    expect(compareSignals({ reference, actual, signals: ['out'], window: { start: -2e-16, end: -1e-16 } }, resolve, 100))
      .toMatchObject({ pass: false, comparisons: [{ maxAbsError: 2e-16, xAtWorstError: -2e-16 }] });
  });

  it('preserves unwindowed RMS interpolation behavior', () => {
    const reference = { x: [0, 1e308], signals: { out: [0, 1e308] } };
    const actual = { x: [1e-16, 2e-16], signals: { out: [0, 0] } };
    expect(compareSignals({ reference, actual, signals: ['out'], includeRmsError: true }, resolve, 100))
      .toMatchObject({ pass: true, comparisons: [{ maxAbsError: 0, rmsAbsError: 0 }] });
  });

  it('compares interpolated real endpoints on an axis whose span overflows', () => {
    const reference = { x: [-1e308, 1e308], signals: { out: [0, 2] } };
    const actual = { x: [-1e308, 1e308], signals: { out: [0, 0] } };
    const input = { reference, actual, signals: ['out'], window: { start: -5e307, end: 5e307 }, includeRmsError: true };
    expect(compareSignals(input, resolve, 100)).toMatchObject({
      pass: false, comparisons: [{ maxAbsError: 1.5, xAtWorstError: 5e307, rmsAbsError: expect.closeTo(Math.sqrt(13 / 12), 12) }],
    });
  });

  it('compares interpolated complex magnitude and phase on an overflowing axis', () => {
    const reference = { x: [-1e308, 1e308], signals: { out: [{ magnitude: 0, phaseDegrees: 0 }, { magnitude: 2, phaseDegrees: 20 }] } };
    const actual = { x: [-1e308, 1e308], signals: { out: [{ magnitude: 0, phaseDegrees: 0 }, { magnitude: 0, phaseDegrees: 0 }] } };
    expect(compareSignals({ reference, actual, signals: ['out'], window: { start: -5e307, end: 5e307 } }, resolve, 100))
      .toMatchObject({ pass: false, comparisons: [{ maxAbsError: 1.5, phase: { maxAbsError: 15, pass: false } }] });
  });

  it('keeps only clipped irregular union knots and deduplicates exact endpoints', () => {
    const r = { x: [0, 0.5, 1, 2], signals: { out: [0, 0.5, 1, 2] } };
    const a = { x: [0.25, 0.5, 1.25, 1.75], signals: { out: [0, 0, 0, 0] } };
    expect(compareSignals({ ...base, reference: r, actual: a, window: { start: 0.5, end: 1.5 } }, resolve, 100))
      .toMatchObject({ overlap: [0.5, 1.5], pointsCompared: 4, comparisons: [{ maxAbsError: 1.5, xAtWorstError: 1.5, rmsAbsError: expect.closeTo(Math.sqrt(13 / 12), 12) }] });
    expect(compareSignals({ ...base, reference: r, actual: a, window: { start: -1, end: 1.5 } }, resolve, 100))
      .toMatchObject({ overlap: [0.25, 1.5], pointsCompared: 5, comparisons: [{ maxAbsError: 1.5 }] });
  });

  it('ignores a spike outside the window but detects one inside', () => {
    const zero = { x: [0, 1, 2, 3, 4], signals: { out: [0, 0, 0, 0, 0] } };
    const spike = { x: [0, 1, 2, 3, 4], signals: { out: [0, 0, 0, 2, 0] } };
    const opts = { reference: zero, actual: spike, signals: ['out'], absTolerance: 0.1 };
    expect(compareSignals({ ...opts, window: { start: 0, end: 1.5 } }, resolve, 100)).toMatchObject({ pass: true, comparisons: [{ maxAbsError: 0 }] });
    expect(compareSignals({ ...opts, window: { start: 2, end: 4 } }, resolve, 100)).toMatchObject({ pass: false, comparisons: [{ maxAbsError: 2, xAtWorstError: 3 }] });
  });

  it.each([null, {}, { start: NaN, end: 1 }, { start: 0, end: Infinity }, { start: -Infinity, end: 1 }, { start: 1, end: 1 }, { start: 2, end: 1 }, { start: 0, end: 1, extra: 1 }])('rejects invalid window %j', window => {
    expect(compareSignals({ ...base, window }, resolve, 100)).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
  });

  it.each([{ start: 2, end: 3 }, { start: 3, end: 4 }, { start: -2, end: 0 }])('rejects zero or disjoint overlap %j', window => {
    expect(compareSignals({ ...base, window }, resolve, 100)).toMatchObject({ error: { code: 'EMPTY_OVERLAP' } });
  });

  it('counts inserted endpoints against the resource limit', () => {
    const input = { ...base, window: { start: 0.5, end: 1.5 } };
    expect(compareSignals(input, resolve, 1)).toMatchObject({ error: { code: 'RESOURCE_LIMIT' } });
    expect(compareSignals(input, resolve, 2)).toMatchObject({ pointsCompared: 2 });
  });

  it('uses the same window for job-backed sources', () => {
    const result = { status: 'complete' as const, analyses: [{ type: 'tran' as const, analysisIndex: 0, timeS: [0, 2], voltagesV: { out: [0, 2] }, currentsA: {} }] };
    const input = { reference: { jobId: 'ref', analysis: 0 }, actual: { x: [0, 2], axisUnit: 's', signals: { 'v(out)': [0, 0] } }, signals: ['v(out)'], window: { start: 0.5, end: 1.5 }, includeRmsError: true };
    expect(compareSignals(input, () => result, 100)).toMatchObject({ overlap: [0.5, 1.5], comparisons: [{ maxAbsError: 1.5, rmsAbsError: expect.closeTo(Math.sqrt(13 / 12), 12) }] });
  });

  it('interpolates complex magnitude and unwrapped phase at clipped endpoints', () => {
    const r = { x: [0, 2], signals: { out: [{ magnitude: 1, phaseDegrees: 170 }, { magnitude: 3, phaseDegrees: -170 }] } };
    const a = { x: [0, 2], signals: { out: [{ magnitude: 2, phaseDegrees: -180 }, { magnitude: 2, phaseDegrees: -180 }] } };
    const input = { reference: r, actual: a, signals: ['out'], window: { start: 0.5, end: 1.5 } };
    expect(compareSignals(input, resolve, 100)).toMatchObject({ overlap: [0.5, 1.5], pointsCompared: 2, comparisons: [{ maxAbsError: 0.5, xAtWorstError: 0.5, phase: { maxAbsError: 5, xAtWorstError: 0.5 } }] });
    expect(compareSignals({ ...input, includeRmsError: true }, resolve, 100)).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
  });

  it('keeps the existing output unchanged when window is absent', () => {
    expect(JSON.stringify(compareSignals(base, resolve, 100))).toBe('{"pass":false,"overlap":[0,2],"pointsCompared":2,"comparisons":[{"signal":"out","maxAbsError":2,"maxRelError":1,"xAtWorstError":2,"firstExceededX":2,"pass":false,"rmsAbsError":1.1547005383792515}]}');
  });

  it('advertises the schema and compares a real transient result through executeTool', async () => {
    const simulation = await executeTool('spice_simulate', { request: { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\nR1 out 0 1k\n.tran 1n 2n' } } });
    expect(simulation.isError).not.toBe(true);
    const args = { reference: { result: simulation.structuredContent, analysis: 0 }, actual: { x: [0, 2e-9], axisUnit: 's', signals: { 'v(out)': [0, 0] } }, signals: ['v(out)'], window: { start: 0.5e-9, end: 1.5e-9 }, includeRmsError: true };
    const tool = MCP_TOOLS.find(t => t.name === 'spice_compare')!;
    expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid).toBe(true);
    expect(await executeTool('spice_compare', args)).toMatchObject({ structuredContent: { overlap: [0.5e-9, 1.5e-9], comparisons: [{ maxAbsError: expect.closeTo(1, 10), rmsAbsError: expect.closeTo(1, 10) }] } });
    expect(await executeTool('spice_compare', { ...args, window: { start: 2, end: 1 } })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  }, 30000);
});
