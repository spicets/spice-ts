import { describe, expect, it } from 'vitest';
import { mapProtocolErrorV1, simulateProtocolV1, validateProtocolV1 } from './adapter.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

const temperatures = [-40, 27, 85];
const dc = { type: 'dc' as const, source: 'V1', start: 0, stop: 1, step: 0.5 };
function document(tc = true): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [],
    circuit: { nets: ['in'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { dc: 0 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { resistance: 1000, ...(tc ? { TC1: 0.001 } : {}) } },
      ...(!tc ? [{ type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { capacitance: 1e-6 } }] : []),
    ] }, analyses: [dc], temperatureSweep: { values: temperatures },
  };
}
function request(doc = document()): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice-ts', document: doc }, options: { nominalTemperature: 27 } };
}

describe('native TEMP LIST with DC', () => {
  it.each([true, false])('matches text and analytic currents (temperature-dependent resistor: %s)', async tc => {
    const native = await simulateProtocolV1(request(document(tc)));
    const text = await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `V1 in 0 0\nR1 in 0 1000${tc ? ' TC1=0.001' : '\nC1 in 0 1u'}\n.options TNOM=27\n.step TEMP LIST -40 27 85\n.dc V1 0 1 0.5` } });
    expect(native.analyses).toHaveLength(3);
    expect(text.analyses).toHaveLength(3);
    for (const [index, actual] of native.analyses.entries()) {
      const expected = text.analyses[index]!;
      if (actual.type !== 'dc' || expected.type !== 'dc') throw new Error('expected DC');
      expect(actual.step).toEqual({ index, parameter: 'TEMP', value: temperatures[index] });
      expect(actual.analysisIndex).toBe(0);
      expect(actual.axis).toEqual({ name: 'V1', unit: 'V', values: [0, 0.5, 1] });
      expect(actual.axis).toEqual(expected.axis);
      expect(actual.step).toEqual(expected.step);
      for (const [point, voltage] of actual.axis.values.entries()) {
        const current = actual.currentsA.V1![point]!;
        const analytic = -voltage / (1000 * (1 + (tc ? 0.001 * (temperatures[index]! - 27) : 0)));
        expect(Math.abs(current - analytic)).toBeLessThan(1e-12);
        for (const [a, b] of [[current, expected.currentsA.V1![point]!], [actual.voltagesV.in![point]!, expected.voltagesV.in![point]!]]) {
          expect(Math.abs(a! - b!) / Math.max(1e-12, Math.abs(b!))).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('rejects mixed analyses and invalid DC controls at their paths', async () => {
    for (const [analyses, path] of [
      [[{ type: 'op' }, dc], '/input/document/analyses/1/type'],
      [[dc, { type: 'op' }], '/input/document/analyses/0/type'],
      [[{ ...dc, step: 0 }], '/input/document/analyses/0/step'],
      [[{ ...dc, source: 'missing' }], '/input/document/analyses/0/source'],
    ] as const) {
      const doc = document();
      doc.analyses = [...analyses] as SpiceTsCircuitDocumentV1['analyses'];
      for (const execute of [simulateProtocolV1, validateProtocolV1]) {
        await expect(execute(request(doc)).catch(mapProtocolErrorV1)).resolves.toMatchObject({ code: 'INVALID_REQUEST', details: { path } });
      }
    }
  });
  it('retains the DC result point limit across all temperatures', async () => {
    const input = request();
    input.options = { limits: { maxResultPoints: 8 } };
    await expect(simulateProtocolV1(input).catch(mapProtocolErrorV1)).resolves.toMatchObject({ code: 'RESOURCE_LIMIT', details: { limit: 'maxResultPoints' } });
  });
  it('preserves nested DC coordinates under temperature steps', async () => {
    const doc = document();
    doc.circuit.nets.push('b');
    doc.circuit.components.push({ type: 'V', id: 'V2', name: 'V2', ports: [{ name: 'p', net: 'b' }, { name: 'n', net: '0' }], params: { dc: 0 } });
    doc.circuit.components.push({ type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'b' }, { name: 'n', net: '0' }], params: { resistance: 1000 } });
    doc.analyses = [{ ...dc, secondary: { source: 'V2', start: 0, stop: 1, step: 1 } }];
    const native = await simulateProtocolV1(request(doc));
    const text = await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 0\nR1 in 0 1000 TC1=0.001\nV2 b 0 0\nR2 b 0 1000\n.options TNOM=27\n.step TEMP LIST -40 27 85\n.dc V1 0 1 0.5 V2 0 1 1' } });
    expect(native.analyses).toHaveLength(3);
    for (const [index, result] of native.analyses.entries()) {
      const reference = text.analyses[index]!;
      if (result.type !== 'dc' || reference.type !== 'dc') throw new Error('expected DC');
      expect(result.step).toEqual(reference.step);
      expect(result.axis).toEqual(reference.axis);
      expect(result.secondaryAxis).toEqual(reference.secondaryAxis);
      expect(result.voltagesV).toEqual(reference.voltagesV);
      expect(result.currentsA.V1).toEqual(reference.currentsA.V1);
      expect(result.currentsA.V2).toEqual(reference.currentsA.V2);
      expect(result).toMatchObject({ secondaryAxis: { name: 'V2', unit: 'V', values: [0, 0, 0, 1, 1, 1] } });
    }
  });
});
