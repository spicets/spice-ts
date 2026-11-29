import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function document(params: Record<string, number | string> = {}, loaded = false, sweep = false): SpiceTsCircuitDocumentV1 {
  return {
    format: 'spice-ts', schemaVersion: '1.0',
    models: [{ name: 'DM', type: 'D', params: { IS: 1e-12, N: 1 } }], subcircuits: [],
    circuit: { nets: ['supply', 'd'], components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: '0' }], params: { dc: loaded ? 1 : 0.6 } },
      ...(loaded ? [{ type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'supply' }, { name: 'n', net: 'd' }], params: { resistance: 1000 } }] : []),
      { type: 'D', id: 'D1', name: 'D1', ports: [{ name: 'anode', net: loaded ? 'd' : 'supply' }, { name: 'cathode', net: '0' }], model: 'DM', params },
    ] }, analyses: sweep ? [{ type: 'dc', source: 'V1', start: 0.5, stop: 0.75, step: 0.05 }] : [{ type: 'op' }],
  };
}
const native = (doc: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document: doc } });
function text(params: Record<string, number | string>, loaded = false, sweep = false): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice', source: `V1 supply 0 ${loaded ? 1 : 0.6}\n${loaded ? 'R1 supply d 1000\n' : ''}D1 ${loaded ? 'd' : 'supply'} 0 DM ${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(' ')}\n.model DM D IS=1e-12 N=1\n${sweep ? '.dc V1 0.5 0.75 0.05' : '.op'}` } };
}
function compare(actual: number, expected: number) {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, 1e-6 * Math.abs(expected)));
}

describe('native diode geometry', () => {
  it('scales fixed-bias current sixfold for AREA=2 M=3', async () => {
    const baseline = (await simulateProtocolV1(native(document()))).analyses[0];
    const scaled = (await simulateProtocolV1(native(document({ AREA: 2, M: 3 })))).analyses[0];
    if (baseline?.type !== 'op' || scaled?.type !== 'op') throw new Error('expected op');
    expect(Math.abs(baseline.currentsA.V1!)).toBeGreaterThan(1e-6);
    compare(scaled.currentsA.V1!, 6 * baseline.currentsA.V1!);
    console.info(`fixed bias: default=${baseline.currentsA.V1} A combined=${scaled.currentsA.V1} A`);
  });
  it.each([
    ['default', {}, 1], ['AREA', { AREA: 2 }, 2], ['M', { M: 3 }, 3], ['combined', { AREA: 2, M: 3 }, 6],
  ] as const)('%s agrees with text for OP and loaded DC sweep', async (label, params, factor) => {
    let maxAbs = 0;
    let maxRelative = 0;
    const check = (a: number, b: number) => {
      compare(a, b);
      maxAbs = Math.max(maxAbs, Math.abs(a - b));
      maxRelative = Math.max(maxRelative, Math.abs(a - b) / Math.max(1e-12, Math.abs(b)));
    };
    const base = (await simulateProtocolV1(native(document()))).analyses[0];
    const fixed = (await simulateProtocolV1(native(document(params)))).analyses[0];
    const fixedText = (await simulateProtocolV1(text(params))).analyses[0];
    if (base?.type !== 'op' || fixed?.type !== 'op' || fixedText?.type !== 'op') throw new Error('expected op');
    check(fixed.currentsA.V1!, fixedText.currentsA.V1!);
    compare(fixed.currentsA.V1!, factor * base.currentsA.V1!);
    for (const sweep of [false, true]) {
      const a = (await simulateProtocolV1(native(document(params, true, sweep)))).analyses[0];
      const b = (await simulateProtocolV1(text(params, true, sweep))).analyses[0];
      if (a?.type === 'op' && b?.type === 'op') {
        check(a.voltagesV.d!, b.voltagesV.d!);
        check(a.currentsA.V1!, b.currentsA.V1!);
        expect(a.voltagesV.d!).toBeGreaterThan(0.4);
        expect(Math.abs(a.currentsA.V1!)).toBeGreaterThan(1e-5);
        console.info(`${label} loaded OP: voltage=${a.voltagesV.d} V current=${a.currentsA.V1} A`);
      } else if (a?.type === 'dc' && b?.type === 'dc') {
        expect(a.axis.values.length).toBeGreaterThanOrEqual(5);
        expect(a.axis.values).toEqual(b.axis.values);
        for (const key of ['d'] as const) a.voltagesV[key]!.forEach((value, i) => check(value, b.voltagesV[key]![i]!));
        a.currentsA.V1!.forEach((value, i) => check(value, b.currentsA.V1![i]!));
        expect(Math.abs(a.currentsA.V1!.at(-1)!)).toBeGreaterThan(1e-5);
      } else throw new Error('unexpected analysis');
    }
    console.info(`${label} native/text worst abs=${maxAbs}, normalized relative=${maxRelative}`);
  });
  it('preserves positional ports and modelName selection', async () => {
    const doc = document({ AREA: 2, modelName: 'DM' });
    const diode = doc.circuit.components[1]!;
    delete diode.model;
    diode.ports = [{ name: '0', net: 'supply' }, { name: '1', net: '0' }];
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1(text({ AREA: 2 }))).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected op');
    compare(a.currentsA.V1!, b.currentsA.V1!);
  });
  it('preserves an empty modelName as the default model', async () => {
    const doc = document({ modelName: '' });
    delete doc.circuit.components[1]!.model;
    doc.models = [];
    const result = await executeProtocolV1(native(doc));
    expect(result.ok).toBe(true);
  });
  it.each(['AREA', 'M'])('rejects invalid %s with its exact path', async field => {
    for (const value of [0, -1, NaN, Infinity, -Infinity, '2']) {
      const doc = document();
      doc.circuit.components[1]!.params[field] = value;
      const result = await executeProtocolV1(native(doc));
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/circuit/components/1/params/${field}` } } });
    }
  });
  it.each(['PJ', 'TEMP', 'DTEMP', 'THERMAL', 'unknown', 'x/y~z', 'spice-ts'])('rejects unsupported %s instead of dropping it', async field => {
    const doc = document();
    doc.circuit.components[1]!.params[field] = 1;
    const result = await executeProtocolV1(native(doc));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/circuit/components/1/params/${field.replaceAll('~', '~0').replaceAll('/', '~1')}` } } });
  });
  it('validates diode parameters inside subcircuits at their original path', async () => {
    const doc = document();
    doc.subcircuits.push({ name: 'cell', ports: ['a', 'b'], components: [{ type: 'D', id: 'Dsub', name: 'Dsub', ports: [{ name: 'anode', net: 'a' }, { name: 'cathode', net: 'b' }], model: 'DM', params: { AREA: 0 } }] });
    const result = await executeProtocolV1(native(doc));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: '/input/document/subcircuits/0/components/0/params/AREA' } } });
  });
  it('preserves unsupported parameter pointers inside subcircuits', async () => {
    const doc = document();
    doc.subcircuits.push({ name: 'cell', ports: ['a', 'b'], components: [{ type: 'D', id: 'Dsub', name: 'Dsub', ports: [{ name: 'anode', net: 'a' }, { name: 'cathode', net: 'b' }], model: 'DM', params: { 'spice-ts': 1 } }] });
    const result = await executeProtocolV1(native(doc));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', message: 'Invalid native field at /input/document/subcircuits/0/components/0/params/spice-ts', details: { path: '/input/document/subcircuits/0/components/0/params/spice-ts' } } });
  });
  it('rejects a third thermal port', async () => {
    const doc = document();
    doc.circuit.components[1]!.ports.push({ name: 'thermal', net: 't' });
    expect(await executeProtocolV1(native(doc))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: '/input/document/circuit/components/1/ports' } } });
  });
  it('preserves geometry in a native subcircuit', async () => {
    const doc = document();
    const diode = doc.circuit.components.pop()!;
    diode.ports = [{ name: 'anode', net: 'a' }, { name: 'cathode', net: 'b' }];
    diode.params = { AREA: 2, M: 3 };
    doc.subcircuits.push({ name: 'cell', ports: ['a', 'b'], components: [diode] });
    doc.circuit.components.push({ type: 'X', id: 'X1', name: 'X1', ports: [{ name: 'a', net: 'supply' }, { name: 'b', net: '0' }], subcircuit: 'cell', params: {} });
    const a = (await simulateProtocolV1(native(doc))).analyses[0];
    const b = (await simulateProtocolV1(text({ AREA: 2, M: 3 }))).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected op');
    compare(a.currentsA.V1!, b.currentsA.V1!);
  });
});
