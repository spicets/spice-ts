import { describe, expect, it } from 'vitest';
import { NoiseResult, simulateNoiseProtocolV1 } from '@spice-ts/core';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { noiseMetrics, noiseMetricsArgs } from './noise-metrics.js';
import { executeTool, MCP_TOOLS, type ExecutionWorker } from './server.js';
import { EventEmitter } from 'node:events';

const spectrum = (f: number[], y: number[]) => new NoiseResult(f, 'out', 'V1', y, y, undefined, undefined);
const metrics = (f: number[], y: number[], bandHz: [number, number], bandsHz?: [number, number][]) =>
  noiseMetrics(spectrum(f, y), { bandHz, bandsHz, includeOutputNoiseFlatness: true });
const netlist = 'V1 in 0 AC 1\nR1 in out 1k\nR2 out 0 2k\n.noise V(out) V1 dec 20 10 1000\n.end';

describe('output noise spectral flatness', () => {
  it('accepts the opt-in selector and rejects non-booleans', () => {
    expect(noiseMetricsArgs({ netlist, includeOutputNoiseFlatness: true })).toMatchObject({ includeOutputNoiseFlatness: true });
    for (const value of ['true', 1, null, []]) {
      try { noiseMetricsArgs({ netlist, includeOutputNoiseFlatness: value }); expect.fail('accepted invalid selector'); }
      catch (e) { expect(e).toMatchObject({ code: 'INVALID_REQUEST' }); }
    }
  });
  it('is one for white PSD and 2/e for a zero endpoint affine PSD', () => {
    expect(metrics([1, 1.3, 2], [3, 3, 3], [1, 2]).outputNoiseFlatness).toBeCloseTo(1, 14);
    expect(metrics([1, 2], [0, Math.SQRT2], [1, 2]).outputNoiseFlatness).toBeCloseTo(2 / Math.E, 14);
  });
  it.each([1e-150, 1, 1e150])('is invariant under amplitude scaling %s and nonuniform sampling', scale => {
    const r = metrics([1, 1.25, 2], [0, Math.sqrt(0.5) * scale, Math.SQRT2 * scale], [1, 2], [[1.25, 1.75]]);
    expect(r.outputNoiseFlatness).toBeCloseTo(2 / Math.E, 14);
    // Mean log x over [1/4, 3/4] is [(x log x - x)] / (1/2).
    const primitive = (x: number) => x * Math.log(x) - x;
    const expected = Math.exp((primitive(0.75) - primitive(0.25)) / 0.5) / 0.5;
    expect(r.bandResults![0].outputNoiseFlatness).toBeCloseTo(expected, 14);
  });
  it('handles positive-width zero intervals and zero power independently', () => {
    const r = metrics([1, 2, 3], [0, 0, 1], [1, 3], [[1, 2], [2, 3]]);
    expect(r.outputNoiseFlatness).toBe(0);
    expect(r.bandResults![0]).toMatchObject({ outputNoiseFlatness: null, outputNoiseFlatnessReason: 'zero integrated output noise' });
    expect(r.bandResults![1].outputNoiseFlatness).toBeCloseTo(2 / Math.E, 14);
  });
  it('preserves the default output and rejects invalid spectra and bands', () => {
    const s = spectrum([1, 2], [1, 1]);
    const plain = noiseMetrics(s, { bandsHz: [[1, 2]] });
    expect(noiseMetrics(s, { bandsHz: [[1, 2]], includeOutputNoiseFlatness: false })).toEqual(plain);
    expect(plain).not.toHaveProperty('outputNoiseFlatness');
    expect(plain.bandResults![0]).not.toHaveProperty('outputNoiseFlatness');
    for (const [f, y] of [[[1, 1], [1, 1]], [[1, 2], [1, NaN]], [[1, 2], [1, -1]]]) {
      try { metrics(f, y, [1, 2]); expect.fail('accepted invalid spectrum'); }
      catch (e) { expect(e).toMatchObject({ code: 'INVALID_REQUEST' }); }
    }
    try { metrics([1, 2], [1, 1], [1, 1]); expect.fail('accepted degenerate band'); }
    catch (e) { expect(e).toMatchObject({ code: 'INVALID_REQUEST' }); }
  });
  it('validates MCP schemas and returns one for a simulated resistor divider', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_noise_metrics')!;
    const validator = new AjvJsonSchemaValidator();
    const args = { netlist, bandHz: [20, 800], bandsHz: [[30, 300]], includeOutputNoiseFlatness: true };
    expect(validator.getValidator(tool.inputSchema)(args).valid).toBe(true);
    expect(validator.getValidator(tool.inputSchema)({ ...args, includeOutputNoiseFlatness: 'true' }).valid).toBe(false);
    const result = await executeTool(tool.name, args);
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(validator.getValidator(tool.outputSchema!)(result.structuredContent).valid).toBe(true);
    const content = result.structuredContent as { outputNoiseFlatness: number; bandResults: { outputNoiseFlatness: number }[] };
    expect(content.outputNoiseFlatness).toBeCloseTo(1, 12);
    expect(content.bandResults[0].outputNoiseFlatness).toBeCloseTo(1, 12);
  });
  it('uses one noise worker with or without the selector', async () => {
    let calls = 0;
    class Worker extends EventEmitter {
      postMessage(message: { request: Parameters<typeof simulateNoiseProtocolV1>[0] }) { calls++; void simulateNoiseProtocolV1(message.request).then(result => this.emit('message', { type: 'result', result }), error => this.emit('error', error)); }
      terminate() { return 0; }
    }
    for (const flag of [false, true]) {
      calls = 0;
      const result = await executeTool('spice_noise_metrics', { netlist, includeOutputNoiseFlatness: flag }, { workerFactory: () => new Worker() as unknown as ExecutionWorker });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      expect(calls).toBe(1);
    }
  });
});
