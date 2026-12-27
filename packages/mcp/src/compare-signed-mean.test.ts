import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS, createToolExecutor } from './server.js';

const wave = (x: number[], y: number[]) => ({ x, signals: { out: y } });
const base = { reference: wave([0, 3], [0, 0]), actual: wave([0, 1, 3], [0, 1, 3]), signals: ['out'] };
const mean = (response: Awaited<ReturnType<typeof executeTool>>) => (response.structuredContent as { comparisons: { meanSignedError: number }[] }).comparisons[0].meanSignedError;

describe('spice_compare signed mean error', () => {
  it('integrates an analytic ramp with sign, without changing pass or existing fields', async () => {
    const legacy = await executeTool('spice_compare', { ...base, absTolerance: 2 });
    const response = await executeTool('spice_compare', { ...base, absTolerance: 2, includeMeanError: true });
    expect(mean(response)).toBeCloseTo(1.5, 14);
    expect(mean(await executeTool('spice_compare', { ...base, reference: base.actual, actual: base.reference, includeMeanError: true }))).toBeCloseTo(-1.5, 14);
    const data = response.structuredContent as { comparisons: Array<Record<string, unknown>> };
    const { meanSignedError: _mean, ...comparison } = data.comparisons[0];
    expect({ ...data, comparisons: [comparison] }).toEqual(legacy.structuredContent);
    expect((await executeTool('spice_compare', { ...base, absTolerance: 2, includeMeanError: false })).structuredContent).toEqual(legacy.structuredContent);
    const tool = MCP_TOOLS.find(t => t.name === 'spice_compare')!;
    const validator = new AjvJsonSchemaValidator();
    expect(validator.getValidator(tool.inputSchema)({ ...base, includeMeanError: true }).valid).toBe(true);
    expect(validator.getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
  });

  it.each([
    [wave([0, 3], [2, 2]), 2],
    [wave([0, 3], [-2, -2]), -2],
    [wave([0, 1, 3], [-1, -1 / 3, 1]), 0],
    [wave([0, 0.1, 0.5, 1, 3], [0, 0.1, 0.5, 1, 3]), 1.5],
  ])('integrates constants, cancellation and nonuniform knots', async (actual, expected) => {
    expect(mean(await executeTool('spice_compare', { ...base, actual, includeMeanError: true }))).toBeCloseTo(expected, 12);
  });

  it('integrates only the common interval with interpolated endpoints', async () => {
    const response = await executeTool('spice_compare', { ...base, reference: wave([1, 3], [0, 0]), actual: wave([0, 2, 4], [0, 2, 4]), includeMeanError: true });
    expect(response.structuredContent).toMatchObject({ overlap: [1, 3] });
    expect(mean(response)).toBeCloseTo(2, 14);
  });

  it('combines a requested window with signed mean and RMS metrics', async () => {
    const request = { ...base, window: { start: 0.5, end: 1.5 }, includeMeanError: true, includeRmsError: true };
    const tool = MCP_TOOLS.find(t => t.name === 'spice_compare')!;
    expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(request).valid).toBe(true);
    const response = await executeTool('spice_compare', request);
    expect(response.structuredContent).toMatchObject({ overlap: [0.5, 1.5], comparisons: [{ meanSignedError: expect.closeTo(1, 14), rmsAbsError: expect.closeTo(Math.sqrt(13 / 12), 12) }] });
  });

  it('preserves window endpoint interpolation for signed means', async () => {
    const reference = wave([0, 1e308], [0, 0]);
    const actual = wave([0, 1e308], [0, 1e308]);
    const response = await executeTool('spice_compare', { reference, actual, signals: ['out'], window: { start: 1e-16, end: 2e-16 }, includeMeanError: true });
    expect(mean(response) / 1.5e-16).toBeCloseTo(1, 14);
  });

  it('preserves a small signed residual between cancelling large areas', async () => {
    const x = [0, 1, 2, 3, 4, 5, 6];
    const response = await executeTool('spice_compare', { reference: wave(x, x.map(() => 0)), actual: wave(x, [1e200, 1e200, 0, 1, 0, -1e200, -1e200]), signals: ['out'], includeMeanError: true });
    expect(mean(response)).toBeCloseTo(1 / 6, 14);
  });

  it.each([
    { x: [0, 1, 2, 3], y: Array(4).fill(Number.MAX_VALUE), expected: Number.MAX_VALUE },
    { x: [0, 1, 2], y: [2 ** 54, 1, -(2 ** 54)], expected: 0.5 },
    { x: [0, 1, 2, 3, 4, 5, 6], y: [2 ** -1022, 2 ** -1022, 0, 6 * Number.MIN_VALUE, 0, -(2 ** -1022), -(2 ** -1022)], expected: Number.MIN_VALUE },
  ])('preserves finite signed mean for extreme cancellation: $expected', async ({ x, y, expected }) => {
    const response = await executeTool('spice_compare', { reference: wave(x, x.map(() => 0)), actual: wave(x, y), signals: ['out'], includeMeanError: true });
    expect(mean(response)).toBe(expected);
  });

  it('uses stable interpolation for a mean without an explicit window', async () => {
    const response = await executeTool('spice_compare', { reference: wave([1e-16, 2e-16], [0, 0]), actual: wave([0, 1e308], [0, 1e308]), signals: ['out'], includeMeanError: true });
    expect(mean(response) / 1.5e-16).toBeCloseTo(1, 14);
  });

  it('retains a constant subnormal signed bias', async () => {
    const response = await executeTool('spice_compare', { reference: wave([0, 1], [0, 0]), actual: wave([0, 1], [Number.MIN_VALUE, Number.MIN_VALUE]), signals: ['out'], includeMeanError: true });
    expect(mean(response)).toBe(Number.MIN_VALUE);
  });

  it('retains a constant subnormal bias across redundant knots', async () => {
    const x = Array.from({ length: 11 }, (_, i) => i);
    for (const bias of [Number.MIN_VALUE, -Number.MIN_VALUE]) {
      const response = await executeTool('spice_compare', { reference: wave(x, x.map(() => 0)), actual: wave(x, x.map(() => bias)), signals: ['out'], includeMeanError: true });
      expect(mean(response)).toBe(bias);
    }
  });

  it('handles finite extreme axis and values', async () => {
    const response = await executeTool('spice_compare', { ...base, reference: wave([-1e308, 0, 1e308], [0, 0, 0]), actual: wave([-1e308, 1e308], [1e200, 1e200]), includeMeanError: true });
    expect(mean(response) / 1e200).toBeCloseTo(1, 12);
    expect(Number.isFinite(mean(response))).toBe(true);
  });

  it('retains a representable mean from a very narrow interval', async () => {
    const x = [0, 1e-200, 1e200];
    const response = await executeTool('spice_compare', { ...base, reference: wave(x, [0, 0, 0]), actual: wave(x, [1e200, 0, 0]), includeMeanError: true });
    expect(mean(response) / 1e-200).toBeCloseTo(0.5, 12);
  });

  it('rejects invalid flags, complex signals and zero-width overlap', async () => {
    const complex = { x: [0, 3], signals: { out: [{ magnitude: 1, phaseDegrees: 0 }, { magnitude: 1, phaseDegrees: 0 }] } };
    for (const request of [
      { ...base, includeMeanError: 'true' },
      { ...base, reference: complex, actual: complex, includeMeanError: true },
      { ...base, actual: wave([3, 4], [0, 0]), includeMeanError: true },
      { ...base, reference: wave([0], [1]), actual: wave([0], [2]), includeMeanError: true },
    ]) expect(await executeTool('spice_compare', request)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation', retryable: false, details: {} } } });
  });

  it('matches inline and job-backed completed simulation results', async () => {
    const execute = createToolExecutor();
    const request = { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\nR1 out 0 1k\n.tran 1n 2n' } };
    const started = await execute('spice_simulation_start', { request });
    const { jobId, cursor } = started.structuredContent as { jobId: string; cursor: string };
    let next = cursor;
    await expect.poll(async () => {
      const read = await execute('spice_simulation_read', { jobId, cursor: next });
      const data = read.structuredContent as { status: string; nextCursor?: string };
      if (data.nextCursor) next = data.nextCursor;
      return data.status;
    }, { timeout: 15000 }).toBe('complete');
    const result = await execute('spice_simulate', { request });
    const inline = result.structuredContent;
    const opts = { actual: { jobId, analysis: 0 }, signals: ['v(out)'], includeMeanError: true };
    const byJob = await execute('spice_compare', { ...opts, reference: { jobId, analysis: 0 } });
    const byInline = await execute('spice_compare', { ...opts, reference: { result: inline, analysis: 0 } });
    expect(byJob.structuredContent).toEqual(byInline.structuredContent);
    expect(byJob).toMatchObject({ structuredContent: { comparisons: [{ meanSignedError: 0 }] } });
  });
});
