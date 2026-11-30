import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function document(params: Record<string, number | string> = {}): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0',
    models: [{ name: 'QM', type: 'NPN', params: { IS: 1e-15, BF: 100 } }], subcircuits: [],
    circuit: { nets: ['c', 'b'], components: [
      { type: 'V', id: 'VC', name: 'VC', ports: [{ name: 'p', net: 'c' }, { name: 'n', net: '0' }], params: { dc: 1 } },
      { type: 'V', id: 'VB', name: 'VB', ports: [{ name: 'p', net: 'b' }, { name: 'n', net: '0' }], params: { dc: 0.7 } },
      { type: 'Q', id: 'Q1', name: 'Q1', ports: [{ name: 'collector', net: 'c' }, { name: 'base', net: 'b' }, { name: 'emitter', net: '0' }], model: 'QM', params },
    ] }, analyses: [{ type: 'op' }],
  };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
const text: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice', source: 'VC c 0 1\nVB b 0 0.7\nQ1 c b 0 QM AREA=2 M=3\n.model QM NPN IS=1e-15 BF=100\n.op' } };
function compare(actual: number, expected: number) {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
}

describe('native BJT scaling', () => {
  it('matches text and sixfold collector scaling at fixed bias', async () => {
    const baseline = (await simulateProtocolV1(native(document()))).analyses[0];
    const scaled = (await simulateProtocolV1(native(document({ AREA: 2, M: 3 })))).analyses[0];
    const expected = (await simulateProtocolV1(text)).analyses[0];
    if (baseline?.type !== 'op' || scaled?.type !== 'op' || expected?.type !== 'op') throw new Error('expected op');
    console.info('currents', baseline.currentsA, scaled.currentsA, expected.currentsA);
    compare(scaled.currentsA.VC!, expected.currentsA.VC!);
    compare(scaled.currentsA.VB!, expected.currentsA.VB!);
    compare(scaled.currentsA.VC!, 6 * baseline.currentsA.VC!);
  });
  it.each(['NPN', 'PNP'] as const)('%s OP and three-point DC match text for all geometries', async polarity => {
    let maxAbs = 0;
    let maxRelative = 0;
    for (const params of [{}, { AREA: 2 }, { M: 3 }, { AREA: 2, M: 3 }] as Record<string, number>[]) {
      for (const sweep of [false, true]) {
        const sign = polarity === 'NPN' ? 1 : -1;
        const doc = document(params);
        doc.models[0]!.type = polarity;
        doc.circuit.components[0]!.params.dc = sign;
        doc.circuit.components[1]!.params.dc = sign * 0.7;
        if (sweep) doc.analyses = [{ type: 'dc', source: 'VB', start: sign * 0.625, stop: sign * 0.75, step: sign * 0.0625 }];
        const geometry = Object.entries(params).map(([key, value]) => `${key}=${value}`).join(' ');
        const source = `VC c 0 ${sign}\nVB b 0 ${sign * 0.7}\nQ1 c b 0 QM ${geometry}\n.model QM ${polarity} IS=1e-15 BF=100\n${sweep ? `.dc VB ${sign * 0.625} ${sign * 0.75} ${sign * 0.0625}` : '.op'}`;
        const a = (await simulateProtocolV1(native(doc))).analyses[0];
        const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source } })).analyses[0];
        const check = (x: number, y: number) => {
          compare(x, y);
          maxAbs = Math.max(maxAbs, Math.abs(x - y));
          maxRelative = Math.max(maxRelative, Math.abs(x - y) / Math.max(1e-12, Math.abs(y)));
        };
        if (a?.type === 'op' && b?.type === 'op') {
          for (const key of ['VC', 'VB']) check(a.currentsA[key]!, b.currentsA[key]!);
          console.info(`${polarity} ${geometry || 'default'} native=${JSON.stringify(a.currentsA)} text=${JSON.stringify(b.currentsA)}`);
        } else if (a?.type === 'dc' && b?.type === 'dc') {
          expect(a.axis.values).toEqual(b.axis.values);
          expect(a.axis.values).toHaveLength(3);
          for (const key of ['VC', 'VB']) a.currentsA[key]!.forEach((value, index) => check(value, b.currentsA[key]![index]!));
        } else throw new Error('unexpected analysis');
      }
    }
    console.info(`${polarity} worst abs=${maxAbs} normalized relative=${maxRelative}`);
  });
  it('preserves scaling in a subcircuit', async () => {
    const doc = document({ AREA: 2, M: 3 });
    const transistor = doc.circuit.components.pop()!;
    transistor.ports = [{ name: 'collector', net: 'c1' }, { name: 'base', net: 'b1' }, { name: 'emitter', net: 'e1' }];
    doc.subcircuits.push({ name: 'cell', ports: ['c1', 'b1', 'e1'], components: [transistor] });
    doc.circuit.components.push({ type: 'X', id: 'X1', name: 'X1', ports: [{ name: 'c1', net: 'c' }, { name: 'b1', net: 'b' }, { name: 'e1', net: '0' }], subcircuit: 'cell', params: {} });
    const source = 'VC c 0 1\nVB b 0 0.7\nX1 c b 0 cell\n.subckt cell c1 b1 e1\nQ1 c1 b1 e1 QM AREA=2 M=3\n.ends cell\n.model QM NPN IS=1e-15 BF=100\n.op';
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source } })).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected op');
    for (const key of ['VC', 'VB']) compare(a.currentsA[key]!, b.currentsA[key]!);
  });
  it.each(['AREA', 'M'])('rejects invalid %s at top level and in subcircuits', async field => {
    for (const value of [0, -1, NaN, Infinity, -Infinity, '2', null, true]) {
      for (const subcircuit of [false, true]) {
        const doc = document();
        const transistor = doc.circuit.components[2]!;
        transistor.params[field] = value;
        if (subcircuit) {
          doc.circuit.components.pop();
          doc.subcircuits.push({ name: 'cell', ports: ['c', 'b', 'e'], components: [transistor] });
        }
        const path = subcircuit ? `/input/document/subcircuits/0/components/0/params/${field}` : `/input/document/circuit/components/2/params/${field}`;
        expect(await executeProtocolV1(native(doc))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
      }
    }
  });
  it.each(['TEMP', 'DTEMP', 'IC', 'foo/bar~baz', 'area'])('rejects unsupported %s', async field => {
    const doc = document();
    doc.circuit.components[2]!.params[field] = 1;
    const path = `/input/document/circuit/components/2/params/${field.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    expect(await executeProtocolV1(native(doc))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path } } });
  });
  it('accepts modelName and positional ports, rejects extra terminals', async () => {
    const doc = document({ AREA: 2, modelName: 'QM' });
    const transistor = doc.circuit.components[2]!;
    delete transistor.model;
    transistor.ports = [{ name: '0', net: 'c' }, { name: '1', net: 'b' }, { name: '2', net: '0' }];
    expect((await executeProtocolV1(native(doc))).ok).toBe(true);
    transistor.ports.push({ name: 'substrate', net: '0' });
    expect(await executeProtocolV1(native(doc))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: '/input/document/circuit/components/2/ports' } } });
  });
});
