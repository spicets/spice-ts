import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';
import { tfArgs, tfReport } from './tf.js';
import { createMcpServer } from './index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const tool = MCP_TOOLS.find(t => t.name === 'spice_tf')!;
const inputValid = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
const outputValid = new AjvJsonSchemaValidator().getValidator(tool.outputSchema!);

describe('finite source loading against physical circuits', () => {
  it('advertises and executes all four ratios over MCP transport', async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(); const client = new Client({ name: 'tf-source-test', version: '1' });
    await server.connect(st); await client.connect(ct);
    try {
      const advertised = (await client.listTools()).tools.find(t => t.name === 'spice_tf')!;
      const validateInput = new AjvJsonSchemaValidator().getValidator(advertised.inputSchema);
      const validateOutput = new AjvJsonSchemaValidator().getValidator(advertised.outputSchema!);
      for (const kind of ['V', 'I']) for (const output of ['v(out)', 'i(Vx)']) {
        const netlist = `${kind === 'V' ? 'V1 in 0 1' : 'I1 0 in 1'}\nR1 in out 1k\nR2 out sense 2k\nVx sense 0 0\n.end`;
        const args = { netlist, output, input_source: `${kind}1`, sourceResistanceOhm: 1500 };
        expect(validateInput(args).valid).toBe(true);
        const result = await client.callTool({ name: 'spice_tf', arguments: args });
        expect(result.isError).not.toBe(true);
        expect(validateOutput(result.structuredContent).valid).toBe(true);
      }
    } finally { await client.close(); await server.close(); }
  });
  it.each([
    { type: 'V', name: 'I1', expected: 0.25, unit: 'V/V' },
    { type: 'I', name: 'V1', expected: -750, unit: 'V/A' },
  ])('uses native component type for $type source named $name', async ({ type, name, expected, unit }) => {
    const request = { apiVersion: '1', input: { format: 'spice-ts', document: {
      format: 'spice-ts', schemaVersion: '1.0', analyses: [], models: [], subcircuits: [],
      circuit: { nets: ['in'], components: [
        { type, id: name, name, ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { waveform: 'dc', dc: 1 } },
        { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
      ] },
    } } };
    const result = await executeTool('spice_tf', { request, output: 'v(in)', input_source: name, sourceResistanceOhm: 3000 });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent?.source_loaded_transfer_function).toBeCloseTo(expected, 6);
    expect(result.structuredContent?.units).toMatchObject({ transfer_function: unit, source_loaded_transfer_function: unit });
  });

  it.each(['V', 'I'])('%s input with both output kinds', async kind => {
    const source = kind === 'V' ? 'V1 in 0 1' : 'I1 0 in 1';
    const physical = kind === 'V' ? 'V1 src 0 1\nRs src in 1500' : 'I1 0 in 1\nRs in 0 1500';
    const network = '\nR1 in out 1000\nR2 out sense 2000\nVx sense 0 0\nGback 0 in out 0 0.0001\n.end';
    for (const output of ['v(out)', 'i(Vx)']) {
      const args = { netlist: source + network, input_source: `${kind}1`, output, sourceResistanceOhm: 1500 };
      expect(inputValid(args).valid).toBe(true);
      const actual = await executeTool('spice_tf', args);
      const expected = await executeTool('spice_tf', { ...args, netlist: physical + network, sourceResistanceOhm: undefined });
      expect(actual.isError).not.toBe(true);
      expect(expected.isError).not.toBe(true);
      expect(outputValid(actual.structuredContent).valid).toBe(true);
      const a = actual.structuredContent!.source_loaded_transfer_function as number;
      const e = expected.structuredContent!.transfer_function as number;
      expect(Math.abs(a - e)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(e));
      // KCL gives Vout = 2/3 Vin and input conductance 1/3000 - 0.0001*2/3 = 1/3750.
      // Apply the 1500-ohm series/shunt source, then I(Vx) = Vout/2000.
      const analytic = kind === 'V' ? (output === 'v(out)' ? 10 / 21 : 1 / 4200)
        : (output === 'v(out)' ? 5000 / 7 : 5 / 14);
      expect(Math.abs(a - analytic)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(analytic));
      expect(actual.structuredContent!.units).toMatchObject({ source_loaded_transfer_function: `${output[0] === 'v' ? 'V' : 'A'}/${kind === 'V' ? 'V' : 'A'}` });
    }
  });

  it.each(['V', 'I'])('matches passive analytic %s-input values', async kind => {
    const netlist = `${kind === 'V' ? 'V1 in 0 1' : 'I1 0 in 1'}\nR1 in out 1000\nR2 out sense 2000\nVx sense 0 0\n.end`;
    for (const [output, expected] of [['v(out)', kind === 'V' ? 2 / 4.5 : 2000 / 3], ['i(Vx)', kind === 'V' ? 1 / 4500 : 1 / 3]] as const) {
      const actual = await executeTool('spice_tf', { netlist, output, input_source: `${kind}1`, sourceResistanceOhm: 1500 });
      expect(actual.isError).not.toBe(true);
      expect(Math.abs((actual.structuredContent!.source_loaded_transfer_function as number) - expected)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(expected));
    }
  });

  it('handles signed, zero, singular and extreme input resistances for Norton sources', () => {
    const report = (transfer: number, inputResistance: number, sourceResistanceOhm: number) => tfReport(
      { transfer, inputResistance, outputResistance: 1, inputSource: 'I1', inputSourceKind: 'current' } as Parameters<typeof tfReport>[0],
      tfArgs({ netlist: 'I1 0 in 1', output: 'v(in)', input_source: 'I1', sourceResistanceOhm }),
    );
    expect(report(2, 0, 1).source_loaded_transfer_function).toBe(2);
    expect(report(2, -2, 1).source_loaded_transfer_function).toBe(-2);
    expect(report(2, 1e308, 1e308).source_loaded_transfer_function).toBe(1);
    expect(report(1e300, 1e300, 1e-300).source_loaded_transfer_function! / 1e-300).toBeCloseTo(1, 10);
    expect(() => report(1, -1, 1)).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
  });

  it.each([{ input_source: 'Imissing' }, { output: 'i(Vmissing)' }])('rejects unknown circuit selectors: %j', async extra => {
    const response = await executeTool('spice_tf', { netlist: 'I1 0 in 1\nR1 in 0 1k\n.end', output: 'v(in)', input_source: 'I1', sourceResistanceOhm: 100, ...extra });
    expect(response.isError).toBe(true);
  });
});
