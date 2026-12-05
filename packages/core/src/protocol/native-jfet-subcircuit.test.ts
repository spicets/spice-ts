import { describe, expect, it } from 'vitest';
import { simulateProtocolV1 } from './adapter.js';
import { executeProtocolV1 } from './envelopes.js';
import type { SimulationRequestV1, SpiceTsCircuitDocumentV1 } from './types.js';

function doc(): SpiceTsCircuitDocumentV1 {
  return { format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'JM', type: 'NJF', params: { LEVEL: 1, VTO: -2, BETA: 0.001 } }],
    subcircuits: [{ name: 'CELL', ports: ['d', 'g', 's'], components: [{ type: 'J', id: 'J1', name: 'J1', model: 'JM', ports: [{ name: 'drain', net: 'd' }, { name: 'gate', net: 'g' }, { name: 'source', net: 's' }], params: {} }] }],
    circuit: { nets: ['d', 'g'], components: [
      { type: 'V', id: 'Vd', name: 'Vd', ports: [{ name: 'p', net: 'd' }, { name: 'n', net: '0' }], params: { dc: 3 } },
      { type: 'V', id: 'Vg', name: 'Vg', ports: [{ name: 'p', net: 'g' }, { name: 'n', net: '0' }], params: { dc: -1 } },
      { type: 'X', id: 'X1', name: 'X1', ports: [{ name: '1', net: 'd' }, { name: '2', net: 'g' }, { name: '3', net: '0' }], params: {}, subcircuit: 'CELL' },
    ] }, analyses: [{ type: 'op' }] };
}
const native = (document: SpiceTsCircuitDocumentV1): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice-ts', document } });
const spice = (source: string): SimulationRequestV1 => ({ apiVersion: '1', input: { format: 'spice', source } });

describe('native JFET subcircuit', () => {
  it('matches flat native and text operating points', async () => {
    const d = doc();
    const flat = structuredClone(d);
    flat.circuit.components[2] = { ...flat.subcircuits[0]!.components[0]!, ports: [{ name: 'drain', net: 'd' }, { name: 'gate', net: 'g' }, { name: 'source', net: '0' }] };
    flat.subcircuits = [];
    const expected = await simulateProtocolV1(native(flat));
    const text = await simulateProtocolV1(spice('Vd d 0 3\nVg g 0 -1\n.subckt CELL d g s\nJ1 d g s JM\n.ends CELL\nX1 d g 0 CELL\n.model JM NJF LEVEL=1 VTO=-2 BETA=0.001\n.op'));
    expect(expected.analyses[0]?.type).toBe('op');
    expect(text.analyses[0]?.type).toBe('op');
    const actual = await simulateProtocolV1(native(d));
    const a = actual.analyses[0];
    const b = expected.analyses[0];
    const c = text.analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op' || c?.type !== 'op') throw new Error('expected OP');
    for (const group of ['voltagesV', 'currentsA'] as const) {
      expect(Object.keys(a[group]).sort()).toEqual(Object.keys(b[group]).sort());
      for (const key of Object.keys(a[group])) {
        expect(Math.abs(a[group][key]! - b[group][key]!)).toBeLessThanOrEqual(1e-6 * Math.max(1e-12, Math.abs(b[group][key]!)));
        expect(Math.abs(a[group][key]! - c[group][key]!)).toBeLessThanOrEqual(1e-6 * Math.max(1e-12, Math.abs(c[group][key]!)));
      }
    }
  });
  it.each(['NJF', 'PJF'] as const)('%s OP and DC match text with two scaled instances', async polarity => {
    for (const sweep of [false, true]) {
      const d = doc();
      const sign = polarity === 'NJF' ? 1 : -1;
      d.models[0]!.type = polarity;
      d.circuit.components[0]!.params.dc = 3 * sign;
      d.circuit.components[1]!.params.dc = -sign;
      const j = d.subcircuits[0]!.components[0]!;
      j.ports = [{ name: '2', net: 's' }, { name: '0', net: 'd' }, { name: '1', net: 'g' }];
      j.params = { AREA: 2, M: 3 };
      d.circuit.components.push({ ...structuredClone(d.circuit.components[2]!), id: 'X2', name: 'X2' });
      if (sweep) d.analyses = [{ type: 'dc', source: 'Vg', start: -2 * sign, stop: 0, step: 0.5 * sign }];
      const source = `Vd d 0 ${3 * sign}\nVg g 0 ${-sign}\n.subckt CELL d g s\nJ1 d g s JM AREA=2 M=3\n.ends CELL\nX1 d g 0 CELL\nX2 d g 0 CELL\n.model JM ${polarity} LEVEL=1 VTO=-2 BETA=0.001\n${sweep ? `.dc Vg ${-2 * sign} 0 ${0.5 * sign}` : '.op'}`;
      const actual = (await simulateProtocolV1(native(d))).analyses[0];
      const expected = (await simulateProtocolV1(spice(source))).analyses[0];
      if (!actual || !expected || (actual.type !== 'op' && actual.type !== 'dc') || actual.type !== expected.type) throw new Error('unexpected analysis');
      if (actual.type === 'dc' && expected.type === 'dc') expect(actual.axis.values).toEqual(expected.axis.values);
      for (const group of ['voltagesV', 'currentsA'] as const) {
        expect(Object.keys(actual[group]).sort()).toEqual(Object.keys(expected[group]).sort());
        for (const key of Object.keys(expected[group])) {
          const a = [actual[group][key]].flat() as number[];
          const b = [expected[group][key]].flat() as number[];
          expect(a.length).toBe(b.length);
          expect(a.every(Number.isFinite) && b.every(Number.isFinite)).toBe(true);
          const scale = Math.max(1e-12, ...b.map(Math.abs));
          const error = Math.max(...a.map((value, i) => Math.abs(value - b[i]!) / scale));
          console.info(`${polarity} ${sweep ? 'DC' : 'OP'} ${group}.${key}: expected=${b[0]} actual=${a[0]} points=${a.length} normalizedMaxError=${error}`);
          expect(error).toBeLessThanOrEqual(1e-6);
        }
      }
      const vd = actual.currentsA.Vd;
      expect(Math.abs(Array.isArray(vd) ? vd[vd.length - 1]! : vd!)).toBeGreaterThan(1e-8);
    }
  });
  it.each([
    ['malformed J name', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.name = 'R1'; }, 'name'],
    ['missing model', (d: SpiceTsCircuitDocumentV1) => { delete d.subcircuits[0]!.components[0]!.model; }, 'model'],
    ['unknown model', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.model = 'missing'; }, 'model'],
    ['level 2', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.LEVEL = 2; }, 'model'],
    ['missing port', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.ports.pop(); }, 'ports'],
    ['bad area', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.params.AREA = 0; }, 'params/AREA'],
    ['unsupported param', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.params.TEMP = 27; }, 'params/TEMP'],
    ['unpaired IC', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.params.ICVGS = 1; }, 'params/ICVGS'],
    ['coupling', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.type = 'K'; }, 'type'],
  ] as const)('rejects %s with a nested path', async (_label, mutate, field) => {
    const d = doc(); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/subcircuits/0/components/0/${field}` } } });
  });
  it('preserves unrelated nested subcircuits alongside a JFET cell', async () => {
    const d = doc();
    d.subcircuits.push(
      { name: 'INNER', ports: ['p', 'n'], components: [{ type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'p' }, { name: 'n', net: 'n' }], params: { resistance: 1000 } }] },
      { name: 'OUTER', ports: ['p', 'n'], components: [{ type: 'X', id: 'Xinner', name: 'Xinner', subcircuit: 'INNER', ports: [{ name: '1', net: 'p' }, { name: '2', net: 'n' }], params: {} }] },
    );
    d.circuit.components.push({ type: 'X', id: 'Xouter', name: 'Xouter', subcircuit: 'OUTER', ports: [{ name: '1', net: 'd' }, { name: '2', net: '0' }], params: {} });
    const result = await simulateProtocolV1(native(d));
    const op = result.analyses[0];
    if (op?.type !== 'op') throw new Error('expected OP');
    expect(op.currentsA.Vd).toBeCloseTo(-0.004000000004, 10);
  });
  it('rejects nesting a JFET cell inside another definition', async () => {
    const d = doc();
    d.subcircuits.push({ name: 'OUTER', ports: ['d', 'g', 's'], components: [{ type: 'X', id: 'Xinner', name: 'Xinner', subcircuit: 'CELL', ports: [{ name: '1', net: 'd' }, { name: '2', net: 'g' }, { name: '3', net: 's' }], params: {} }] });
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: '/input/document/subcircuits/1/components/0/type' } } });
  });
  it.each(['nested', 'flat'] as const)('escapes invalid %s JFET parameter names in JSON pointers', async location => {
    const d = doc();
    const j = d.subcircuits[0]!.components[0]!;
    if (location === 'flat') {
      d.circuit.components[2] = { ...j, ports: [{ name: 'drain', net: 'd' }, { name: 'gate', net: 'g' }, { name: 'source', net: '0' }] };
      d.subcircuits = [];
    }
    const component = location === 'flat' ? d.circuit.components[2]! : j;
    component.params['bad/~key'] = 1;
    const prefix = location === 'flat' ? '/input/document/circuit/components/2' : '/input/document/subcircuits/0/components/0';
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `${prefix}/params/bad~1~0key` } } });
  });
  it('rejects local model shadowing explicitly', async () => {
    const d = doc();
    d.subcircuits[0]!.models = [{ name: 'JM', type: 'PJF', params: {} }];
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', details: { path: '/input/document/subcircuits/0/models' } } });
  });

  it('accepts the subcircuit parameter alias and a lowercase J name', async () => {
    const d = doc();
    d.subcircuits[0]!.components[0]!.name = 'j1';
    delete d.circuit.components[2]!.subcircuit;
    d.circuit.components[2]!.params.subcircuit = 'CELL';
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: true });
  });
  it('does not drop AREA or M', async () => {
    const base = doc();
    const scaled = structuredClone(base);
    scaled.subcircuits[0]!.components[0]!.params = { AREA: 2, M: 3 };
    const a = (await simulateProtocolV1(native(base))).analyses[0];
    const b = (await simulateProtocolV1(native(scaled))).analyses[0];
    if (a?.type !== 'op' || b?.type !== 'op') throw new Error('expected OP');
    expect(Math.abs(b.currentsA.Vd! / a.currentsA.Vd! - 6)).toBeLessThan(1e-6);
  });
  it('preserves a lowercase resistor body name and its load current', async () => {
    const d = doc();
    d.subcircuits[0]!.components.push({ type: 'R', id: 'Rextra', name: 'rextra', ports: [{ name: 'p', net: 'd' }, { name: 'n', net: '0' }], params: { resistance: 1000 } });
    const result = await simulateProtocolV1(native(d));
    const op = result.analyses[0];
    if (op?.type !== 'op') throw new Error('expected OP');
    expect(op.currentsA.Vd).toBeCloseTo(-0.004000000004, 10);
  });
  it.each(['*extra', '+extra', 'Cextra'])('rejects body resistor name %s that cannot serialize as a resistor', async name => {
    const d = doc();
    d.subcircuits[0]!.components.push({ type: 'R', id: 'Rextra', name, ports: [{ name: 'p', net: 'd' }, { name: 'n', net: '0' }], params: { resistance: 1000 } });
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: '/input/document/subcircuits/0/components/1/name' } } });
  });

  it.each([
    ['instance port count', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[2]!.ports.pop(); }, '/input/document/circuit/components/2/ports'],
    ['unsupported instance parameter', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[2]!.params.BOGUS = 7; }, '/input/document/circuit/components/2/params/BOGUS'],
    ['escaped instance parameter', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[2]!.params['bad/~key'] = 7; }, '/input/document/circuit/components/2/params/bad~1~0key'],
    ['shadowed instance subcircuit', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[2]!.params.subcircuit = 'OTHER'; }, '/input/document/circuit/components/2/params/subcircuit'],
    ['duplicate model', (d: SpiceTsCircuitDocumentV1) => { d.models.push({ ...structuredClone(d.models[0]!), type: 'PJF' }); }, '/input/document/subcircuits/0/components/0/model'],
    ['invalid model parameter', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.BETA = 'bad'; }, '/input/document/models/0/params/BETA'],
    ['unsupported model parameter', (d: SpiceTsCircuitDocumentV1) => { d.models[0]!.params.BOGUS = 1; }, '/input/document/models/0/params/BOGUS'],
    ['unsupported analysis', (d: SpiceTsCircuitDocumentV1) => { d.analyses = [{ type: 'ac', variation: 'dec', points: 10, startFreq: 1, stopFreq: 1000 }]; }, '/input/document/analyses/0/type'],
    ['nested instance', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components.push({ type: 'X', id: 'X2', name: 'X2', subcircuit: 'CELL', ports: [], params: {} }); }, '/input/document/subcircuits/0/components/1/type'],
  ] as const)('rejects %s explicitly', async (_label, mutate, path) => {
    const d = doc(); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
  });

  it.each([
    ['comma port and net', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.ports[0] = 'd,'; d.subcircuits[0]!.components[0]!.ports[0]!.net = 'd,'; }, '/input/document/subcircuits/0/ports'],
    ['comment nested net', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.ports[0]!.net = 'd//x'; }, '/input/document/subcircuits/0/components/0/ports'],
    ['brace nested net', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.ports[0]!.net = 'd{x'; }, '/input/document/subcircuits/0/components/0/ports'],
    ['comma nested net', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.ports[0]!.net = 'd,'; }, '/input/document/subcircuits/0/components/0/ports'],
    ['comma nested name', (d: SpiceTsCircuitDocumentV1) => { d.subcircuits[0]!.components[0]!.name = 'J,1'; }, '/input/document/subcircuits/0/components/0/name'],
    ['malformed local models', (d: SpiceTsCircuitDocumentV1) => { (d.subcircuits[0] as unknown as { models: unknown }).models = {}; }, '/input/document/subcircuits/0/models'],
    ['extra X field', (d: SpiceTsCircuitDocumentV1) => { d.circuit.components[2]!.model = 'IGNORED'; }, '/input/document/circuit/components/2/model'],
    ['escaped J field', (d: SpiceTsCircuitDocumentV1) => { (d.subcircuits[0]!.components[0] as unknown as Record<string, unknown>)['bad/~key'] = 1; }, '/input/document/subcircuits/0/components/0/bad~1~0key'],
  ] as const)('rejects review regression %s', async (_label, mutate, path) => {
    const d = doc(); mutate(d);
    expect(await executeProtocolV1(native(d))).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path } } });
  });

});
