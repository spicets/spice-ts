import { describe, expect, it } from 'vitest';
import { executeProtocolV1 } from './envelopes.js';
import { mapProtocolErrorV1, simulateProtocolV1 } from './adapter.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function document(params: Record<string, number> = {}): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [],
    circuit: { nets: ['in'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { dc: 5 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { resistance: 1000, ...params } },
    ] }, analyses: [{ type: 'op' }],
  };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });

describe('native resistor scaling', () => {
  it('M=2 draws 10 mA from a 5 V source', async () => {
    const result = await executeProtocolV1(native(document({ M: 2 })));
    if (!result.ok || result.data.analyses[0]?.type !== 'op') throw new Error('expected OP');
    console.info('M=2 source current', result.data.analyses[0].currentsA.V1);
    expect(result.data.analyses[0].currentsA.V1).toBeCloseTo(-0.01, 9);
  });

  it.each([
    [{}, -0.005], [{ M: 2 }, -0.01], [{ SCALE: 2 }, -0.0025], [{ M: 2, SCALE: 2 }, -0.005],
  ] as [Record<string, number>, number][])('matches OP and DC text and Ohm law for %j', async (params, expectedCurrent) => {
    const doc = document(params);
    const original = structuredClone(doc);
    const fields = Object.entries(params).map(([key, value]) => `${key}=${value}`).join(' ');
    for (const sweep of [false, true]) {
      doc.analyses = sweep ? [{ type: 'dc', source: 'V1', start: 1, stop: 5, step: 2 }] : [{ type: 'op' }];
      const a = (await simulateProtocolV1(native(doc))).analyses[0];
      const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `V1 in 0 5\nR1 in 0 1000 ${fields}\n${sweep ? '.dc V1 1 5 2' : '.op'}` } })).analyses[0];
      if (a?.type === 'op' && b?.type === 'op') {
        check(a.currentsA.V1!, b.currentsA.V1!);
        check(a.currentsA.V1!, expectedCurrent);
        check(a.voltagesV.in!, b.voltagesV.in!);
        console.info(`OP ${fields || 'default'} native current=${a.currentsA.V1} text current=${b.currentsA.V1} expected=${expectedCurrent} voltage=${a.voltagesV.in}`);
      } else if (a?.type === 'dc' && b?.type === 'dc') {
        expect(a.axis.values).toEqual(b.axis.values);
        expect(a.axis.values).toHaveLength(3);
        for (const key of ['V1']) a.currentsA[key]!.forEach((v, i) => check(v, b.currentsA[key]![i]!));
        a.voltagesV.in!.forEach((v, i) => check(v, b.voltagesV.in![i]!));
        console.info(`DC ${fields || 'default'} native current=${JSON.stringify(a.currentsA.V1)} text current=${JSON.stringify(b.currentsA.V1)} voltage=${JSON.stringify(a.voltagesV.in)}`);
      } else throw new Error('unexpected analysis');
    }
    doc.analyses = [{ type: 'op' }];
    expect(doc).toEqual(original);
  });

  it.each<Record<string, number>>([{}, { M: 2 }, { SCALE: 2 }, { M: 2, SCALE: 2 }])('matches loaded AC text at every point for %j', async params => {
    const doc = document(params);
    doc.circuit.nets.push('out');
    doc.circuit.components[0]!.params = { waveform: 'ac', dc: 5, magnitude: 1, phase: 0 };
    doc.circuit.components[1]!.ports[1]!.net = 'out';
    doc.circuit.components.push({ type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 1000 } });
    doc.circuit.components.push({ type: 'C', id: 'C1', name: 'C1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { capacitance: 1e-6 } });
    doc.analyses = [{ type: 'ac', variation: 'lin', points: 3, startFreq: 10, stopFreq: 1000 }];
    const original = structuredClone(doc);
    const fields = Object.entries(params).map(([key, value]) => `${key}=${value}`).join(' ');
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `V1 in 0 DC 5 AC 1\nR1 in out 1000 ${fields}\nR2 out 0 1000\nC1 out 0 1u\n.ac lin 3 10 1000` } })).analyses[0];
    if (a?.type !== 'ac' || b?.type !== 'ac') throw new Error('expected AC');
    expect(a.frequencyHz).toEqual(b.frequencyHz);
    expect(a.frequencyHz).toHaveLength(3);
    for (const [actual, expected] of [[a.voltagePhasors.out!, b.voltagePhasors.out!], [a.currentPhasors.V1!, b.currentPhasors.V1!]] as const) {
      expect(actual).toHaveLength(expected.length);
      actual.forEach((v, i) => {
        const w = expected[i]!;
        for (const fn of [Math.cos, Math.sin]) check(v.magnitude * fn(v.phaseDegrees * Math.PI / 180), w.magnitude * fn(w.phaseDegrees * Math.PI / 180));
      });
    }
    console.info(`AC ${fields || 'default'} native out=${JSON.stringify(a.voltagePhasors.out)} text out=${JSON.stringify(b.voltagePhasors.out)} native current=${JSON.stringify(a.currentPhasors.V1)} text current=${JSON.stringify(b.currentPhasors.V1)}`);
    expect(doc).toEqual(original);
  });

  it('preserves scaling in a subcircuit', async () => {
    const doc = document({ M: 2, SCALE: 4 });
    const resistor = doc.circuit.components.pop()!;
    resistor.ports[0]!.net = 'p';
    doc.subcircuits.push({ name: 'cell', ports: ['p'], components: [resistor] });
    doc.circuit.components.push({ type: 'X', id: 'X1', name: 'X1', ports: [{ name: 'p', net: 'in' }], subcircuit: 'cell', params: {} });
    const original = structuredClone(doc);
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 5\nX1 in cell\n.subckt cell p\nR1 p 0 1000 M=2 SCALE=4\n.ends cell\n.op' } })).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
    check(a.currentsA.V1!, b.currentsA.V1!);
    check(a.currentsA.V1!, -0.0025);
    expect(doc).toEqual(original);
  });

  it.each(['M', 'SCALE'])('validates %s at top level and in subcircuits', async field => {
    for (const value of [0, -1, NaN, Infinity, -Infinity, '2', null, true]) for (const subcircuit of [false, true]) {
      const doc = document();
      const resistor = doc.circuit.components[1]!;
      resistor.params[field] = value as number;
      if (subcircuit) {
        doc.circuit.components.pop();
        resistor.ports[0]!.net = 'p';
        doc.subcircuits.push({ name: 'cell', ports: ['p'], components: [resistor] });
        doc.circuit.components.push({ type: 'X', id: 'X1', name: 'X1', ports: [{ name: 'p', net: 'in' }], subcircuit: 'cell', params: {} });
      }
      const original = structuredClone(doc);
      const path = subcircuit ? `/input/document/subcircuits/0/components/0/params/${field}` : `/input/document/circuit/components/1/params/${field}`;
      await expect(simulateProtocolV1(native(doc)).catch(mapProtocolErrorV1)).resolves.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation', details: { path } });
      expect(doc).toEqual(original);
    }
  });
});

function check(actual: number, expected: number): void {
  expect(Number.isFinite(actual) && Number.isFinite(expected)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-9, 1e-6 * Math.abs(expected)));
}
