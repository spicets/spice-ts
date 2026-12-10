import { describe, expect, it, vi } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';

const workerCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('node:worker_threads', async importOriginal => {
  const original = await importOriginal<typeof import('node:worker_threads')>();
  return { ...original, Worker: class extends original.Worker {
    override postMessage(...args: Parameters<InstanceType<typeof original.Worker>['postMessage']>) {
      workerCalls.count++;
      return super.postMessage(...args);
    }
  } };
});

const netlist = 'V1 in 0 DC 10 AC 10\nRtop in out 1k\nRbottom out 0 1k\n.end';
const selector = { device: 'rbottom', parameter: 'resistance' };
const top = { device: 'RTOP', parameter: 'resistance' };
const schema = MCP_TOOLS.find(t => t.name === 'spice_sensitivity')!.inputSchema;
const validate = new AjvJsonSchemaValidator().getValidator(schema);
const components = [
  { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { waveform: 'ac', dc: 10, magnitude: 10, phase: 0 } },
  { type: 'R', id: 'Rtop', name: 'Rtop', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
  { type: 'R', id: 'Rbottom', name: 'Rbottom', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
];
const document = { format: 'spice-ts', schemaVersion: '1.0', circuit: { components, nets: ['in', 'out'] }, analyses: [], models: [], subcircuits: [] };
const request = { apiVersion: '1', input: { format: 'spice-ts', document } };
type Entry = { device: string; parameter: string; absolute: number; normalised: number };
type AcEntry = { device: string; parameter: string; absolute: { real: number; imaginary: number }; normalised: { real: number; imaginary: number } };
async function run(args: Record<string, unknown>) {
  const response = await executeTool('spice_sensitivity', args);
  expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  const outputSchema = MCP_TOOLS.find(t => t.name === 'spice_sensitivity')!.outputSchema!;
  expect(new AjvJsonSchemaValidator().getValidator(outputSchema)(response.structuredContent).valid).toBe(true);
  return response.structuredContent!;
}

describe('sensitivity parameter selection', () => {
  it('selects the bottom resistor before top on the public DC tool', async () => {
    const args = { netlist, output: 'v(out)', top: 1, parameterSelectors: [selector] };
    expect(validate(args).valid).toBe(true);
    const entries = (await run(args)).entries as Entry[];
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ device: 'Rbottom', parameter: 'resistance' });
    expect(entries[0]!.absolute).toBeCloseTo(0.0025, 12);
    expect(entries[0]!.normalised).toBeCloseTo(2.5, 9);
  });

  it('preserves default results, analytic signs and tie ordering', async () => {
    const base = { netlist, output: 'v(out)' };
    const operatingPoint = await executeTool('spice_simulate', { request: { apiVersion: '1', input: {
      format: 'spice', source: netlist.replace('.end', '.op\n.end'),
    } } });
    expect(operatingPoint.structuredContent).toMatchObject({ analyses: [{ type: 'op', voltagesV: { out: 5 } }] });
    const omitted = await run(base);
    expect(JSON.stringify(await run({ ...base, analysis: 'dc' }))).toBe(JSON.stringify(omitted));
    const all = (omitted.entries as Entry[]).filter(e => e.parameter === 'resistance');
    expect(all).toHaveLength(2);
    expect(all.find(e => e.device === 'Rtop')!.absolute).toBeCloseTo(-0.0025, 12);
    expect(all.find(e => e.device === 'Rbottom')!.absolute).toBeCloseTo(0.0025, 12);
    expect((await run({ ...base, parameterSelectors: [top, selector], top: 1 })).entries).toEqual(all.slice(0, 1));
  });

  it.each([{ netlist }, { request }])('works for text and native JSON with one real worker invocation %#', async input => {
    const args = { ...input, output: 'v(out)', parameterSelectors: [selector] };
    expect(validate(args).valid).toBe(true);
    workerCalls.count = 0;
    const result = await run(args);
    expect(workerCalls.count).toBe(1);
    expect(result.entries).toMatchObject([{ device: 'Rbottom', absolute: expect.closeTo(0.0025, 12) }]);
  });

  it.each([{ netlist }, { request }])('selects complex AC derivatives at all frequencies %#', async input => {
    const args = { ...input, output: 'v(out)', analysis: 'ac', sweep: { type: 'lin', points: 3, fstart: 10, fstop: 100 }, parameterSelectors: [selector, top] };
    expect(validate(args).valid).toBe(true);
    const all = await run(args);
    const limited = await run({ ...args, top: 1 });
    const points = all.points as { frequency: number; entries: AcEntry[] }[];
    const limitedPoints = limited.points as typeof points;
    expect(points).toHaveLength(3);
    for (const [i, point] of points.entries()) {
      expect(point.entries).toHaveLength(2);
      for (const e of point.entries) {
        expect(e.absolute.real).toBeCloseTo(e.device === 'Rtop' ? -0.0025 : 0.0025, 12);
        expect(e.absolute.imaginary).toBe(0);
        expect(e.normalised.real).toBeCloseTo(e.device === 'Rtop' ? -2.5 : 2.5, 9);
        expect(e.normalised.imaginary).toBe(0);
      }
      expect(limitedPoints[i]!.entries).toEqual(point.entries.slice(0, 1));
    }
  });

  it.each([null, [], 'bad', [{}], [{ device: '', parameter: 'resistance' }], [{ device: 'R1', parameter: '' }], [{ ...selector, extra: true }], Array.from({ length: 1001 }, (_, i) => ({ device: `R${i}`, parameter: 'resistance' }))])('rejects invalid selector shape %# in schema and execution', async parameterSelectors => {
    const args = { netlist, output: 'v(out)', parameterSelectors };
    expect(validate(args).valid).toBe(false);
    expect(await executeTool('spice_sensitivity', args)).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
  });

  it.each([[selector, { ...selector, device: 'RBOTTOM' }], [{ device: 'missing', parameter: 'resistance' }], [{ ...selector, parameter: 'Resistance' }], [selector, { device: 'Rtop', parameter: 'bad' }], [{ ...selector, device: ' ' }]].map(parameterSelectors => ({ parameterSelectors })))('rejects duplicate, unknown, or blank pairs %#', async ({ parameterSelectors }) => {
    expect(await executeTool('spice_sensitivity', { netlist, output: 'v(out)', top: 1, parameterSelectors })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
  });
});
