import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';

const request = (reverse = false) => ({ apiVersion: '1' as const, input: { format: 'spice' as const, source: `* resistor\nV1 in 0 0\nVsense in out 0\nR1 out 0 1k\n.dc V1 ${reverse ? '4 0 -1' : '0 4 1'}\n.end` } });
const base = { request: request(), sweptSource: 'V1', output: 'v(out)', currentSignal: 'i(Vsense)', sweepPoints: [2] };
const tool = MCP_TOOLS.find(t => t.name === 'spice_dc_metrics')!;
type Power = { sweepPoint: number; power: { value: number | null; unit: string; reason?: string } };
const powers = (response: Awaited<ReturnType<typeof executeTool>>) => (response.structuredContent as { powerSpots: Power[] }).powerSpots;

describe('DC spot power', () => {
  it.each([false, true])('returns signed power and interpolates separately (descending=%s)', async reverse => {
    const opts = { ...base, request: request(reverse), sweepPoints: [2, 1.5, 5, -1, 1.5], includeSpotPower: true };
    const load = await executeTool(tool.name, opts);
    expect(load.isError, JSON.stringify(load.structuredContent)).not.toBe(true);
    const spots = powers(load);
    expect(spots.map(s => s.sweepPoint)).toEqual(opts.sweepPoints);
    expect(spots[0].power.value).toBeCloseTo(0.004, 12);
    expect(spots[1].power.value).toBeCloseTo(0.00225, 12);
    expect(spots[4]).toEqual(spots[1]);
    expect(spots[2].power).toEqual({ value: null, unit: 'W', reason: 'Outside sweep range' });
    expect(spots[3].power).toEqual({ value: null, unit: 'W', reason: 'Outside sweep range' });
    const source = await executeTool(tool.name, { ...opts, output: 'v(in,0)', currentSignal: 'i(V1)' });
    expect(source.isError, JSON.stringify(source.structuredContent)).not.toBe(true);
    expect(powers(source)[0].power.value).toBeCloseTo(-0.004, 12);
    expect(powers(source)[1].power.value).toBeCloseTo(-0.00225, 12);
    const inverse = await executeTool(tool.name, { ...opts, output: 'v(0,out)' });
    expect(powers(inverse)[0].power.value).toBeCloseTo(-0.004, 12);
    const validator = new AjvJsonSchemaValidator();
    expect(validator.getValidator(tool.outputSchema!)(load.structuredContent).valid).toBe(true);
    expect(validator.getValidator(tool.inputSchema)({ ...opts }).valid).toBe(true);
  });

  it('leaves default and false outputs unchanged', async () => {
    const plain = await executeTool(tool.name, base);
    const disabled = await executeTool(tool.name, { ...base, includeSpotPower: false });
    expect(plain.isError).not.toBe(true);
    expect(plain.structuredContent).not.toHaveProperty('powerSpots');
    expect(disabled.structuredContent).toEqual(plain.structuredContent);
  });

  it('rejects invalid combinations as INVALID_REQUEST', async () => {
    const currentSweep = { apiVersion: '1' as const, input: { format: 'spice' as const, source: '* current sweep\nI1 in 0 0\nR1 in 0 1k\n.dc I1 0 0.004 0.001\n.end' } };
    const invalid = [
      { includeSpotPower: 'yes' },
      { includeSpotPower: true, currentSignal: undefined },
      { includeSpotPower: true, sweepPoints: undefined },
      { includeSpotPower: true, includeSpotResistance: true },
      { includeSpotPower: true, currentSignal: 'i(missing)' },
      { includeSpotPower: true, request: currentSweep, sweptSource: 'I1', input: 'v(in)' },
    ];
    for (const args of invalid) {
      expect(await executeTool(tool.name, { ...base, ...args })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
  });
});
