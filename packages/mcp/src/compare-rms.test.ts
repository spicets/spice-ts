import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { SimulationResultV1 } from '@spice-ts/core/protocol';
import { compareSignals } from './compare.js';
import { executeTool, MCP_TOOLS } from './server.js';

const reference = { x: [0, 2], signals: { out: [0, 0] } };
const actual = { x: [0, 2], signals: { out: [0, 2] } };
const args = { reference, actual, signals: ['out'], includeRmsError: true };

describe('spice_compare axis-weighted RMS error', () => {
  it('advertises RMS in the input schema', () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_compare')!;
    expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid).toBe(true);
  });

  it('calculates the linear ramp RMS', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_compare')!;
    const response = await executeTool('spice_compare', args);
    expect(response).toMatchObject({ structuredContent: { comparisons: [{ rmsAbsError: expect.closeTo(2 / Math.sqrt(3), 12) }] } });
    expect(new AjvJsonSchemaValidator().getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
  });

  it('serves the advertised schemas and RMS over a real MCP connection', async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/stdio.ts'], cwd: process.cwd(), stderr: 'pipe' });
    const client = new Client({ name: 'rms-test', version: '1' });
    try {
      await client.connect(transport);
      const tool = (await client.listTools()).tools.find(t => t.name === 'spice_compare')!;
      expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid).toBe(true);
      const response = await client.callTool({ name: 'spice_compare', arguments: args });
      expect(response).toMatchObject({ structuredContent: { comparisons: [{ rmsAbsError: expect.closeTo(2 / Math.sqrt(3), 12) }] } });
      expect(new AjvJsonSchemaValidator().getValidator(tool.outputSchema!)(response.structuredContent).valid).toBe(true);
    } finally { await client.close(); }
  }, 60000);

  it.each([
    ['triangle', [0, 1, 2], [0, 1, 0], Math.sqrt(1 / 3)],
    ['identical', [0, 1, 2], [0, 0, 0], 0],
    ['nonuniform redundant ramp knots', [0, 0.01, 0.02, 0.7, 2], [0, 0.01, 0.02, 0.7, 2], 2 / Math.sqrt(3)],
    ['constant offset', [0, 2], [3, 3], 3],
  ])('computes %s against an independent analytic result', async (_label, x, y, expected) => {
    const response = await executeTool('spice_compare', { ...args, actual: { x, signals: { out: y } } });
    expect(response).toMatchObject({ structuredContent: { comparisons: [{ rmsAbsError: expect.closeTo(expected, 12) }] } });
  });

  it('uses the clipped window, supports voltage and current signals, and retains maximum gates', async () => {
    const reference = { x: [1, 3], axisUnit: 's', signals: { 'v(out)': [0, 0], 'i(r1)': [2, 2] } };
    const actual = { x: [0, 2, 4], axisUnit: 's', signals: { 'v(out)': [0, 2, 4], 'i(r1)': [3, 3, 3] } };
    const base = { reference, actual, signals: ['v(out)', 'i(r1)'], absTolerance: 1.5 };
    const without = await executeTool('spice_compare', base);
    const withRms = await executeTool('spice_compare', { ...base, includeRmsError: true });
    expect(withRms).toMatchObject({ structuredContent: { pass: false, overlap: [1, 3], comparisons: [
      { signal: 'v(out)', rmsAbsError: expect.closeTo(Math.sqrt(13 / 3), 12), maxAbsError: 3, firstExceededX: 2, pass: false },
      { signal: 'i(r1)', rmsAbsError: 1, maxAbsError: 1, pass: true },
    ] } });
    const strip = (result: typeof withRms) => {
      const data = result.structuredContent as { comparisons: Array<Record<string, unknown>> };
      return { ...data, comparisons: data.comparisons.map(({ rmsAbsError: _rms, ...rest }) => rest) };
    };
    expect(strip(withRms)).toEqual(without.structuredContent);
    expect(JSON.stringify(without)).not.toContain('rmsAbsError');
    expect((await executeTool('spice_compare', { ...base, includeRmsError: false })).structuredContent).toEqual(without.structuredContent);
  });

  it('compares embedded and job-backed voltage and current results', async () => {
    const result = { status: 'complete', analyses: [{ type: 'tran', analysisIndex: 0, timeS: [0, 1, 2], voltagesV: { out: [0, 1, 2] }, currentsA: { r1: [1, 1, 1] } }] };
    const zero = { x: [0, 2], axisUnit: 's', signals: { 'v(out)': [0, 0], 'i(r1)': [0, 0] } };
    const opts = { actual: zero, signals: ['v(out)', 'i(r1)'], includeRmsError: true };
    const embedded = await executeTool('spice_compare', { ...opts, reference: { result, analysis: 0 } });
    expect(embedded).toMatchObject({ structuredContent: { comparisons: [{ rmsAbsError: expect.closeTo(2 / Math.sqrt(3), 12) }, { rmsAbsError: 1 }] } });
    const job = compareSignals({ ...opts, reference: { jobId: 'complete', analysis: 0 } }, id => {
      expect(id).toBe('complete');
      return result as SimulationResultV1;
    }, 100);
    expect(job).toEqual(embedded.structuredContent);
  });

  it('retains a representable contribution from an extremely narrow interval', () => {
    const x = [0, 1e-200, 1e200];
    const result = compareSignals({ ...args, reference: { x, signals: { out: [0, 0, 0] } }, actual: { x, signals: { out: [1e200, 0, 0] } } }, () => { throw new Error('unexpected job'); }, 100);
    expect(result).toMatchObject({ comparisons: [{ rmsAbsError: expect.closeTo(1 / Math.sqrt(3), 12) }] });
  });

  it('retains contributions with widely different local error scales', () => {
    const x = [0, 1e-200, 1e200];
    const result = compareSignals({ ...args, reference: { x, signals: { out: [0, 0, 0] } }, actual: { x, signals: { out: [1e200, 0, 1] } } }, () => { throw new Error('unexpected job'); }, 100);
    expect(result).toMatchObject({ comparisons: [{ rmsAbsError: expect.closeTo(Math.sqrt(2 / 3), 12) }] });
  });

  it('interpolates overflowing axis spans for RMS without changing maximum metrics', () => {
    const input = { ...args, reference: { x: [-1e308, 0, 1e308], signals: { out: [0, 0, 0] } }, actual: { x: [-1e308, 1e308], signals: { out: [0, 2] } } };
    const resolve = () => { throw new Error('unexpected job'); };
    const result = compareSignals(input, resolve, 100);
    const baseline = compareSignals({ ...input, includeRmsError: false }, resolve, 100);
    expect(result).toMatchObject({ comparisons: [{ rmsAbsError: expect.closeTo(2 / Math.sqrt(3), 12) }] });
    if (result.comparisons && baseline.comparisons) {
      const { rmsAbsError: _rms, ...rest } = result.comparisons[0];
      expect(rest).toEqual(baseline.comparisons[0]);
    } else throw new Error('comparison failed');
  });

  it('accepts a completed transient job via the tool executor', async () => {
    const { createToolExecutor } = await import('./server.js');
    const execute = createToolExecutor();
    const started = await execute('spice_simulation_start', { request: { apiVersion: '1', input: { format: 'spice', source: 'V1 out 0 1\nR1 out 0 1k\n.tran 1n 2n' } } });
    expect(started.isError).not.toBe(true);
    const { jobId, cursor } = started.structuredContent as { jobId: string; cursor: string };
    let next = cursor;
    await expect.poll(async () => {
      const read = await execute('spice_simulation_read', { jobId, cursor: next });
      const data = read.structuredContent as { status: string; nextCursor?: string };
      if (data.nextCursor) next = data.nextCursor;
      return data.status;
    }, { timeout: 15000 }).toBe('complete');
    expect(await execute('spice_compare', { reference: { jobId, analysis: 0 }, actual: { jobId, analysis: 0 }, signals: ['v(out)'], includeRmsError: true }))
      .toMatchObject({ structuredContent: { pass: true, comparisons: [{ rmsAbsError: 0 }] } });
  });

  it.each([1e200, -1e200])('avoids overflow when finite errors are near %s', async amplitude => {
    const result = await executeTool('spice_compare', { ...args, reference: { x: [0, 2], signals: { out: [-amplitude, -amplitude] } }, actual: { x: [0, 2], signals: { out: [amplitude, amplitude] } } });
    const value = (result.structuredContent as { comparisons: { rmsAbsError: number }[] }).comparisons[0].rmsAbsError;
    expect(Math.abs(value / (2e200) - 1)).toBeLessThanOrEqual(1e-12);
  });

  it('rejects invalid options, complex comparisons, single-point overlap, and nonrepresentable differences', async () => {
    const validate = new AjvJsonSchemaValidator().getValidator(MCP_TOOLS.find(t => t.name === 'spice_compare')!.inputSchema);
    for (const invalid of ['true', 1, null]) {
      expect(validate({ ...args, includeRmsError: invalid }).valid).toBe(false);
      expect(await executeTool('spice_compare', { ...args, includeRmsError: invalid })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    const complex = { x: [0, 2], signals: { out: [{ magnitude: 1, phaseDegrees: 0 }, { magnitude: 1, phaseDegrees: 0 }] } };
    const single = { x: [2, 3], signals: { out: [0, 0] } };
    for (const bad of [
      { ...args, reference: complex, actual: complex },
      { ...args, actual: single },
      { ...args, reference: { x: [0, 2], signals: { out: [-1e308, -1e308] } }, actual: { x: [0, 2], signals: { out: [1e308, 1e308] } } },
    ]) expect(await executeTool('spice_compare', bad)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    expect(await executeTool('spice_compare', { ...args, reference: complex, actual: complex, includeRmsError: false })).toMatchObject({ structuredContent: { pass: true, comparisons: [{ phase: { pass: true } }] } });
    expect(await executeTool('spice_compare', { ...args, actual: single, includeRmsError: false })).toMatchObject({ structuredContent: { overlap: [2, 2] } });
  });
});
