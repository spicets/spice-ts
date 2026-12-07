import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';
import { tfArgs, tfReport } from './tf.js';

const args = { netlist: 'V1 in 0 1\nR1 in 0 1k\n.end', output: 'v(in)', input_source: 'V1' };
const tool = MCP_TOOLS.find(t => t.name === 'spice_tf')!;

describe('source resistance', () => {
  it('retains cross-field restrictions when publishing the tool schema', async () => {
    const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
    expect(validate({ ...args, sourceResistanceOhm: 1000 }).valid).toBe(true);
    expect(validate({ ...args, input_source: 'I1', sourceResistanceOhm: 1000 }).valid).toBe(true);
    expect(validate({ ...args, output: 'i(V1)', sourceResistanceOhm: 1000 }).valid).toBe(true);
    expect(validate({ ...args, sourceResistanceOhm: 1000, loadResistanceOhm: 1000 }).valid).toBe(false);
  });

  it('accepts a finite source resistance and halves the transfer', async () => {
    const input = { ...args, sourceResistanceOhm: 1000 };
    expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(input).valid).toBe(true);
    const result = await executeTool('spice_tf', input);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent?.source_loaded_transfer_function).toBeCloseTo(0.5, 10);
  });
});

describe('source-loaded transfer contract', () => {
  const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
  const outputValid = new AjvJsonSchemaValidator().getValidator(tool.outputSchema!);

  it('preserves the default result shape and returns matching units', async () => {
    const plain = (await executeTool('spice_tf', args)).structuredContent!;
    const loaded = (await executeTool('spice_tf', { ...args, sourceResistanceOhm: 1000 })).structuredContent!;
    expect(plain).toEqual({ output: 'v(in)', input_source: 'V1', transfer_function: 1, input_resistance: 1000,
      output_resistance: 0, units: { transfer_function: 'V/V', input_resistance: 'ohm', output_resistance: 'ohm' } });
    expect(loaded.units).toMatchObject({ source_loaded_transfer_function: 'V/V' });
    expect(outputValid(plain).valid).toBe(true);
    expect(outputValid(loaded).valid).toBe(true);
  });

  it('matches an explicit series source resistor for an unequal passive divider', async () => {
    const netlist = 'V1 in 0 1\nR1 in out 1k\nR2 out 0 2k\n.end';
    const virtual = await executeTool('spice_tf', { netlist, output: 'v(out)', input_source: 'V1', sourceResistanceOhm: 1500 });
    const explicit = await executeTool('spice_tf', { netlist: netlist.replace('V1 in 0 1', 'V1 src 0 1\nRs src in 1.5k'), output: 'v(out)', input_source: 'V1' });
    expect(virtual.isError).not.toBe(true);
    expect(explicit.isError).not.toBe(true);
    expect(virtual.structuredContent?.source_loaded_transfer_function).toBeCloseTo(2 / 4.5, 9);
    expect(virtual.structuredContent?.source_loaded_transfer_function).toBeCloseTo(explicit.structuredContent?.transfer_function as number, 9);
  });

  it('accepts protocol requests and preserves the exclusive selector', async () => {
    const { netlist, ...selectors } = args;
    const request = { apiVersion: '1', input: { format: 'spice', source: netlist } };
    const input = { request, ...selectors, sourceResistanceOhm: 1000 };
    expect(validate(input).valid).toBe(true);
    expect(validate({ ...input, netlist }).valid).toBe(false);
    const result = await executeTool('spice_tf', input);
    expect(result.structuredContent?.source_loaded_transfer_function).toBeCloseTo(0.5, 10);
  });

  it.each([
    { sourceResistanceOhm: 0 }, { sourceResistanceOhm: -1 }, { sourceResistanceOhm: '1' },
    { sourceResistanceOhm: 1, loadResistanceOhm: 1 },
    { sourceResistanceOhm: 1, output: 'v(' },
    { sourceResistanceOhm: 1, output: 'v(out) trailing' },
    { sourceResistanceOhm: 1, output: 'v({out},0)' },
    { sourceResistanceOhm: 1, output: 'v(out,{0})' },
    { sourceResistanceOhm: 1, input_source: 'V1 bad' },
    { sourceResistanceOhm: 1, input_source: 'V1)' },
    { sourceResistanceOhm: 1, unknown: 1 },
  ])('rejects invalid combinations in published schema and runtime: %j', async extra => {
    const request = { ...args, ...extra };
    expect(validate(request).valid).toBe(false);
    expect(await executeTool('spice_tf', request)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });

  it.each(['v(in)', 'V(in,0)', 'v({node})'])('accepts valid voltage selector syntax in schema and runtime: %s', output => {
    const request = { ...args, output, sourceResistanceOhm: 1 };
    expect(validate(request).valid).toBe(true);
    expect(tfArgs(request)).toEqual(request);
  });

  it.each([Infinity, -Infinity, NaN])('rejects non-finite resistance %s', async sourceResistanceOhm => {
    expect(await executeTool('spice_tf', { ...args, sourceResistanceOhm })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });

  const report = (transfer: number, inputResistance: number, sourceResistanceOhm: number) => tfReport(
    { transfer, inputResistance, outputResistance: 1, inputSource: 'V1', inputSourceKind: 'voltage' } as Parameters<typeof tfReport>[0],
    tfArgs({ ...args, sourceResistanceOhm }),
  );
  it('avoids overflow and underflow in intermediate calculations', () => {
    expect(report(2, 1e308, 1e308).source_loaded_transfer_function).toBeCloseTo(1, 12);
    expect(report(1e300, 1e-300, 1e300).source_loaded_transfer_function! / 1e-300).toBeCloseTo(1, 10);
    expect(report(1, -2, 1).source_loaded_transfer_function).toBeCloseTo(2, 12);
  });
  it('rejects singular, nonfinite and unrepresentable results with structured errors', () => {
    for (const [transfer, rin, rs] of [[1, -1, 1], [Infinity, 1, 1], [1e308, -1, 1 + Number.EPSILON], [1e-300, 1e-300, 1e300]]) {
      expect(() => report(transfer, rin, rs)).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    }
  });
});
