import { describe, expect, it } from 'vitest';
import { SParameterResult } from '@spice-ts/core';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { executeTool } from './server.js';
import { sparamsArgs, sparamsInputSchema, sparamsOutputSchema, sparamsReport } from './sparams.js';

const c = (real: number, imaginary = 0) => ({ real, imaginary });
const matched = { source: c(0), load: c(0) };
const pad = '* matched pad\nV1 in 0 dc 0 ac 1 portnum 1 z0 50\nV2 out 0 dc 0 ac 0 portnum 2 z0 50\nR1 in mid 16.666666666666668\nR2 mid out 16.666666666666668\nR3 mid 0 66.66666666666667\n.sp lin 3 100 1000 0\n.end';

describe('sampled terminated reflections', () => {
  it('accepts the public query and returns schema-valid matched reflections', async () => {
    const validator = new AjvJsonSchemaValidator();
    expect(validator.getValidator(sparamsInputSchema)({ netlist: pad, terminatedReflections: matched }).valid).toBe(true);
    const result = await executeTool('spice_sparams', { netlist: pad, terminatedReflections: matched });
    expect(result.isError).not.toBe(true);
    expect(validator.getValidator(sparamsOutputSchema)(result.structuredContent).valid).toBe(true);
    const points = (result.structuredContent as { points: Array<{ terminatedReflections: unknown }> }).points;
    for (const point of points) expect(point.terminatedReflections).toEqual({ input: { real: expect.any(Number), imaginary: expect.any(Number), reason: null }, output: { real: expect.any(Number), imaginary: expect.any(Number), reason: null } });
  });
});

const matrix = (values: Array<ReturnType<typeof c>>, frequencies = [100, 200]) => new SParameterResult(frequencies, ['V1', 'V2'], new Map(values.map((value, i) => [`S_${Math.floor(i / 2) + 1}_${i % 2 + 1}`, frequencies.map(() => ({ ...value }))])));
const terms = { source: c(0.3, -0.2), load: c(-0.2, 0.1) };
const analytic = matrix([c(0.2, 0.1), c(0.15, -0.07), c(1.3, -0.4), c(-0.1, 0.3)]);

describe('terminated reflection calculation', () => {
  it('matches independent complex arithmetic and preserves port pair selection', () => {
    const result = sparamsReport([analytic], { netlist: 'x', portPair: [2, 1], terminatedReflections: terms });
    expect(Object.keys(result.points[0].parameters)).toEqual(['S21']);
    for (const point of result.points) {
      const value = point.terminatedReflections!;
      expect(value.input.reason).toBeNull();
      expect(value.input.real!).toBeCloseTo(0.18517073170731707, 14);
      expect(value.input.imaginary!).toBeCloseTo(0.14746341463414636, 14);
      expect(value.output.reason).toBeNull();
      expect(value.output.real!).toBeCloseTo(-0.0793018310691081, 14);
      expect(value.output.imaginary!).toBeCloseTo(0.2142315416420555, 14);
    }
  });
  it('returns the exact diagonals with matched source and load and omits opt-out', () => {
    const point = sparamsReport([analytic], { netlist: 'x', terminatedReflections: matched }).points[0];
    expect(point.terminatedReflections).toEqual({ input: { ...c(0.2, 0.1), reason: null }, output: { ...c(-0.1, 0.3), reason: null } });
    expect(sparamsReport([analytic], { netlist: 'x' }).points[0]).not.toHaveProperty('terminatedReflections');
  });
  it('rejects malformed, nonfinite, or nonpassive coefficients', () => {
    for (const value of [null, {}, { source: c(0) }, { ...matched, extra: 1 }, { source: { real: 0 }, load: c(0) }, { source: c(NaN), load: c(0) }, { source: c(Infinity), load: c(0) }, { source: c(0.8, 0.6), load: c(0) }, { source: c(0), load: c(-1) }]) {
      expect(() => sparamsArgs({ netlist: 'x', terminatedReflections: value })).toThrow();
    }
  });
  it('rejects unequal references and missing matrix data', () => {
    const unequal = matrix([c(0), c(0), c(1), c(0)]); unequal.referenceImpedances[1] = 75;
    for (const value of [unequal, matrix([c(0), c(0), c(1)])]) expect(() => sparamsReport([value], { netlist: 'x', terminatedReflections: matched })).toThrow();
  });
  it('returns null and reason independently for singular and near-singular denominators', () => {
    for (const diagonal of [2, 2 - Number.EPSILON * 4]) {
      const raw = matrix([c(0), c(0.1), c(0.5), c(diagonal)]);
      const point = sparamsReport([raw], { netlist: 'x', terminatedReflections: { source: c(0), load: c(0.5) } }).points[0];
      expect(point.terminatedReflections!.input).toEqual({ real: null, imaginary: null, reason: expect.stringContaining('near-singular') });
      expect(point.terminatedReflections!.output).toEqual({ ...c(diagonal), reason: null });
      expect(JSON.stringify(point)).not.toMatch(/NaN|Infinity/);
    }
  });
  it('reports arithmetic overflow or underflow instead of an unreliable reflection', () => {
    for (const transmission of [c(1e308), c(1e-320)]) {
      const raw = matrix([c(0), transmission, c(1e2), c(0)]);
      const value = sparamsReport([raw], { netlist: 'x', terminatedReflections: { source: c(0.5), load: c(0.5) } }).points[0].terminatedReflections!;
      expect(value.input).toEqual({ real: null, imaginary: null, reason: expect.stringContaining('nonrepresentable') });
    }
  });
  it('reports division underflow independently instead of an exact zero reflection', () => {
    const raw = matrix([c(0), c(1e-200), c(1), c(1e200)]);
    const value = sparamsReport([raw], { netlist: 'x', terminatedReflections: { source: c(0), load: c(0.5) } }).points[0].terminatedReflections!;
    expect(value.input).toEqual({ real: null, imaginary: null, reason: expect.stringContaining('nonrepresentable') });
    expect(value.output).toEqual({ ...c(1e200), reason: null });
  });
  it('agrees with an independently loaded resistor network via the public tool', async () => {
    const netlist = '* series and shunt resistor network\nV1 in 0 dc 0 ac 1 portnum 1 z0 50\nV2 out 0 dc 0 ac 0 portnum 2 z0 50\nR1 in out 25\nR2 out 0 100\n.sp lin 3 100 1000 0\n.end';
    // Gamma_L = 0.2 corresponds to 75 ohms. Zin = 25 + (100 || 75).
    const result = await executeTool('spice_sparams', { netlist, portPair: [2, 1], terminatedReflections: { source: c(0), load: c(0.2) } });
    expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
    expect(new AjvJsonSchemaValidator().getValidator(sparamsOutputSchema)(result.structuredContent).valid).toBe(true);
    const points = (result.structuredContent as { points: Array<{ parameters: Record<string, unknown>; terminatedReflections: { input: { real: number; imaginary: number; reason: string | null } } }> }).points;
    expect(points).toHaveLength(3);
    for (const point of points) {
      expect(Object.keys(point.parameters)).toEqual(['S21']);
      expect(point.terminatedReflections.input.reason).toBeNull();
      expect(point.terminatedReflections.input.real).toBeCloseTo(0.15151515151515155, 12);
      expect(point.terminatedReflections.input.imaginary).toBeCloseTo(0, 12);
    }
  });
});
