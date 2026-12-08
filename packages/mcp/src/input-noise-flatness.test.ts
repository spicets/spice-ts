import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { NoiseResult, simulateNoiseProtocolV1 } from '@spice-ts/core';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { noiseMetrics, noiseMetricsArgs } from './noise-metrics.js';
import { executeTool, MCP_TOOLS, type ExecutionWorker } from './server.js';

const spectrum = (f: number[], input: number[], source = 'V1') => new NoiseResult(f, 'out', source, f.map(() => 1), input, undefined, undefined);
const netlist = 'V1 in 0 AC 1\nR1 in out 1k\nR2 out 0 2k\n.noise V(out) V1 dec 20 10 1000\n.end';

describe('input-referred noise flatness', () => {
  it('returns one for white input PSD independently of output PSD', () => {
    const result = noiseMetrics(spectrum([1, 2, 5], [3, 3, 3]), { includeInputNoiseFlatness: true });
    expect(result.inputNoiseFlatness).toBeCloseTo(1, 14);
  });
  it.each(['V1', 'I1'])('integrates PSD over nonuniform and clipped bands at extreme scales for %s', source => {
    for (const scale of [1e-150, 1, 1e150]) {
      const result = noiseMetrics(spectrum([1, 1.25, 2], [0, Math.sqrt(0.5) * scale, Math.SQRT2 * scale], source), { includeInputNoiseFlatness: true, bandsHz: [[1.25, 1.75]] });
      const primitive = (x: number) => x * Math.log(x) - x;
      const expected = Math.exp((primitive(0.75) - primitive(0.25)) / 0.5) / 0.5;
      expect(result.inputUnit).toBe(source === 'I1' ? 'A' : 'V');
      expect(result.inputNoiseFlatness).toBeCloseTo(2 / Math.E, 14);
      expect(result.bandResults![0].inputNoiseFlatness).toBeCloseTo(expected, 14);
    }
  });
  it('distinguishes a zero interval from zero power', () => {
    const result = noiseMetrics(spectrum([1, 2, 3], [0, 0, 1]), { includeInputNoiseFlatness: true, bandsHz: [[1, 2], [2, 3]] });
    expect(result.inputNoiseFlatness).toBe(0);
    expect(result.bandResults![0]).toMatchObject({ inputNoiseFlatness: null, inputNoiseFlatnessReason: 'zero integrated input noise' });
    expect(result.bandResults![1].inputNoiseFlatness).toBeCloseTo(2 / Math.E, 14);
  });
  it('keeps the default and output selector independent', () => {
    const s = spectrum([1, 2], [1, 2]);
    const args = { bandsHz: [[1, 2]] as [number, number][], includeOutputNoiseFlatness: true };
    const plain = noiseMetrics(s, args);
    expect(noiseMetrics(s, { ...args, includeInputNoiseFlatness: false })).toEqual(plain);
    expect(plain).not.toHaveProperty('inputNoiseFlatness');
    expect(plain.bandResults![0]).not.toHaveProperty('inputNoiseFlatness');
    const selected = noiseMetrics(s, { ...args, includeInputNoiseFlatness: true });
    expect(selected.outputNoiseFlatness).toEqual(plain.outputNoiseFlatness);
    expect(selected.bandResults![0].outputNoiseFlatness).toEqual(plain.bandResults![0].outputNoiseFlatness);
    expect(noiseMetrics(s, { includeInputNoiseFlatness: true })).not.toHaveProperty('outputNoiseFlatness');
  });
  it('validates selectors, bands and invalid or unrepresentable spectra', () => {
    expect(noiseMetricsArgs({ netlist, includeInputNoiseFlatness: true })).toMatchObject({ includeInputNoiseFlatness: true });
    for (const value of ['true', 1, null, [], undefined]) {
      expect(() => noiseMetricsArgs({ netlist, includeInputNoiseFlatness: value })).toThrowError();
    }
    for (const [f, y] of [[[1, 1], [1, 1]], [[1, 2], [1, NaN]], [[1, 2], [1, -1]], [[1, 101], [1e308, 1e308]]]) {
      try { noiseMetrics(spectrum(f, y), { includeInputNoiseFlatness: true }); expect.fail('accepted invalid spectrum'); }
      catch (e) { expect(e).toMatchObject({ code: 'INVALID_REQUEST' }); }
    }
    expect(() => noiseMetrics(spectrum([1, 2], [1, 1]), { bandHz: [0.5, 2], includeInputNoiseFlatness: true })).toThrowError();
  });
  it('validates MCP schemas and simulates a resistor divider once per request', async () => {
    const tool = MCP_TOOLS.find(t => t.name === 'spice_noise_metrics')!;
    const validator = new AjvJsonSchemaValidator();
    const args = { netlist, bandHz: [20, 800], bandsHz: [[30, 300]], includeInputNoiseFlatness: true };
    expect(validator.getValidator(tool.inputSchema)(args).valid).toBe(true);
    expect(validator.getValidator(tool.inputSchema)({ ...args, includeInputNoiseFlatness: 'true' }).valid).toBe(false);
    let calls = 0;
    class Worker extends EventEmitter {
      postMessage(message: { request: Parameters<typeof simulateNoiseProtocolV1>[0] }) { calls++; void simulateNoiseProtocolV1(message.request).then(result => this.emit('message', { type: 'result', result }), error => this.emit('error', error)); }
      terminate() { return 0; }
    }
    for (const flag of [false, true]) {
      calls = 0;
      const result = await executeTool(tool.name, { ...args, includeInputNoiseFlatness: flag }, { workerFactory: () => new Worker() as unknown as ExecutionWorker });
      expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
      expect(calls).toBe(1);
      expect(validator.getValidator(tool.outputSchema!)(result.structuredContent).valid).toBe(true);
      if (flag) {
        const content = result.structuredContent as { inputNoiseFlatness: number; bandResults: { inputNoiseFlatness: number }[] };
        expect(content.inputNoiseFlatness).toBeCloseTo(1, 12);
        expect(content.bandResults[0].inputNoiseFlatness).toBeCloseTo(1, 12);
      } else expect(result.structuredContent).not.toHaveProperty('inputNoiseFlatness');
    }
  });
});
