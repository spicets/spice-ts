import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool, MCP_TOOLS } from './server.js';
import { sensitivityReport } from './sensitivity.js';
import type { SensitivityResult } from '@spice-ts/core';

const netlist = 'V1 in 0 1\nR1 in out 1k\nR2 out 0 2k\n.end';
const components = [
  { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { waveform: 'dc', dc: 1 } },
  { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
  { type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 2000 } },
];
const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', circuit: { components, nets: ['in', 'out'] }, analyses: [], models: [], subcircuits: [] } } };
const tolerances = [{ device: 'r1', parameter: 'resistance', fraction: 0.01 }, { device: 'R2', parameter: 'resistance', fraction: 0.02 }, { device: 'v1', parameter: 'dc', fraction: 0 }];
const tool = MCP_TOOLS.find(t => t.name === 'spice_sensitivity')!;
const validator = new AjvJsonSchemaValidator();
const inputValid = validator.getValidator(tool.inputSchema);
const outputValid = validator.getValidator(tool.outputSchema!);
type Entry = { device: string; parameter: string; absolute: number };
type Contribution = { device: string; parameter: string; fraction: number; contribution: number };
type Report = { entries: Entry[]; uncertainty: { method: string; outputUnit: string; radius: number; contributions: Contribution[] } };
const close = (actual: number, expected: number, abs = 1e-9, rel = 1e-5) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(abs + rel * Math.abs(expected));
async function run(args: Record<string, unknown>): Promise<Report> {
  expect(inputValid(args).valid).toBe(true);
  const response = await executeTool('spice_sensitivity', args);
  expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
  expect(outputValid(response.structuredContent).valid).toBe(true);
  return response.structuredContent as unknown as Report;
}

describe('DC sensitivity tolerance budget', () => {
  it.each([{ netlist }, { request }])('reports analytic voltage, differential voltage and current for input %#', async input => {
    for (const [output, unit, derivatives] of [
      ['v(out)', 'V', [-2 / 9000, 1 / 9000, 2 / 3]],
      ['v(in,out)', 'V', [2 / 9000, -1 / 9000, 1 / 3]],
      ['i(v1)', 'A', [1 / 9000000, 1 / 9000000, -1 / 3000]],
    ] as const) {
      const args = { ...input, output, relativeTolerances: tolerances };
      const snapshot = JSON.stringify(args);
      const all = await run(args);
      const top = await run({ ...args, top: 1 });
      expect(JSON.stringify(args)).toBe(snapshot);
      expect(top.entries).toEqual(all.entries.slice(0, 1));
      expect(top.uncertainty).toEqual(all.uncertainty);
      expect(all.uncertainty).toMatchObject({ method: 'firstOrderL1', outputUnit: unit });
      let radius = 0;
      for (let i = 0; i < tolerances.length; i++) {
        const t = tolerances[i]!;
        const entry = all.entries.find(e => e.device.toLowerCase() === t.device.toLowerCase() && e.parameter === t.parameter)!;
        const contribution = all.uncertainty.contributions.find(e => e.device === entry.device && e.parameter === entry.parameter)!;
        const expected = Math.abs([1000, 2000, 1][i]! * derivatives[i]!) * t.fraction;
        close(entry.absolute, derivatives[i]!);
        close(contribution.contribution, expected);
        radius += expected;
        console.log('analytic', output, entry.device, 'expected', expected, 'actual', contribution.contribution, 'error', contribution.contribution - expected);
      }
      close(all.uncertainty.radius, radius);
      console.log('radius', output, 'expected', radius, 'actual', all.uncertainty.radius, 'error', all.uncertainty.radius - radius);
      expect(await run(args)).toEqual(all);
    }
  });

  it('approximates independent symmetric perturbed operating points', async () => {
    const relativeTolerances = [{ device: 'R1', parameter: 'resistance', fraction: 0.001 }];
    const report = await run({ netlist, output: 'v(out)', relativeTolerances });
    const voltages: number[] = [];
    for (const value of [999, 1001]) {
      const source = netlist.replace('R1 in out 1k', `R1 in out ${value}`).replace('.end', '.op\n.end');
      const response = await executeTool('spice_simulate', { request: { apiVersion: '1', input: { format: 'spice', source } } });
      expect(response.isError).not.toBe(true);
      const result = response.structuredContent as unknown as { analyses: { voltagesV: { out: number } }[] };
      voltages.push(result.analyses[0]!.voltagesV.out);
    }
    const actual = Math.abs(voltages[1]! - voltages[0]!) / 2;
    const estimate = report.uncertainty.radius;
    close(estimate, actual, 1e-4, 0.01);
    console.log('perturbation', voltages, 'central actual', actual, 'estimate', estimate, 'approximation error', estimate - actual);
  });

  it('preserves legacy shape and filters requested selected pairs', async () => {
    const legacy = await run({ netlist, output: 'v(out)' });
    expect(legacy).not.toHaveProperty('uncertainty');
    const result = await run({ netlist, output: 'v(out)', parameterSelectors: [{ device: 'R1', parameter: 'resistance' }], relativeTolerances: [tolerances[0]] });
    expect(result.uncertainty.contributions).toHaveLength(1);
  });

  it('rejects aggregate overflow even when each contribution is finite', () => {
    const result = { outputType: 'voltage', entries: [
      { device: 'R1', parameter: 'resistance', value: 1, dc: 1e308 },
      { device: 'R2', parameter: 'resistance', value: 1, dc: 1e308 },
    ] } as SensitivityResult;
    expect(() => sensitivityReport(result, { netlist, output: 'v(out)', analysis: 'dc', relativeTolerances: [
      { device: 'R1', parameter: 'resistance', fraction: 1 }, { device: 'R2', parameter: 'resistance', fraction: 1 },
    ] })).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
  });

  it.each([null, [], 'bad', [{}], [{ device: '', parameter: 'resistance', fraction: 0 }], [{ ...tolerances[0], extra: 1 }], ...[-1, 2, NaN, Infinity].map(fraction => [{ ...tolerances[0], fraction }]), Array.from({ length: 1001 }, (_, i) => ({ device: `R${i}`, parameter: 'resistance', fraction: 0 }))])('rejects malformed tolerance list %#', async relativeTolerances => {
    const response = await executeTool('spice_sensitivity', { netlist, output: 'v(out)', relativeTolerances });
    expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
  });

  it.each([
    { relativeTolerances: [tolerances[0], { ...tolerances[0], device: 'R1' }] },
    { relativeTolerances: [{ device: 'R1', parameter: 'Resistance', fraction: 0 }] },
    { relativeTolerances: [{ device: 'missing', parameter: 'resistance', fraction: 0 }] },
    { relativeTolerances: [tolerances[1]], parameterSelectors: [{ device: 'R1', parameter: 'resistance' }] },
    { relativeTolerances: [tolerances[0]], analysis: 'ac', sweep: { type: 'lin', points: 2, fstart: 1, fstop: 2 } },
  ])('rejects duplicate, unknown, unselected, or AC inputs %#', async extra => {
    const response = await executeTool('spice_sensitivity', { netlist, output: 'v(out)', ...extra });
    expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST', phase: 'validation' } } });
  });
});
