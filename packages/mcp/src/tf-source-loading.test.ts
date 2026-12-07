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
      console.log(`oracle ${kind} ${output}: expected=${e} actual=${a} error=${Math.abs(a - e)}`);
      expect(Math.abs(a - e)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(e));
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
      { transfer, inputResistance, outputResistance: 1, inputSource: 'I1' } as Parameters<typeof tfReport>[0],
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
