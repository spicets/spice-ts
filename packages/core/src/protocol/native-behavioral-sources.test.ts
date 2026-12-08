import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { executeProtocolV1 } from '../index.js';
import { protocolSchemasV1 } from './wire/schemas.js';
import type { CircuitComponentV1, NativeAnalysisV1, SimulationRequestV1 } from './types.js';

const ajv = new Ajv2020({ allErrors: true, strict: true });
for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);
const schemaId = 'https://spice-ts.dev/schemas/v1/simulation-request.schema.json';
const component = (type: string, name: string, nets: string[], params: Record<string, string | number>): CircuitComponentV1 => ({
  type, name, id: name, ports: nets.map((net, i) => ({ name: String(i), net })), params,
});
// Author-owned original fixtures. ngspice-47: ngspice -b <deck> with a title,
// .control, set numdgt=15, op, print v(out), dc V1 0.5 1.5 0.5,
// print v(out), quit, .endc and .end. No external fixture material.
const fixtures = {
  voltage: {
    source: 'V1 in 0 1\nB1 out 0 V=v(in)*v(in)+1\nR1 out 0 1000',
    components: [component('V', 'V1', ['in', '0'], { dc: 1 }),
      component('B', 'B1', ['out', '0'], { kind: 'voltage', expression: 'v(in)*v(in)+1' }),
      component('R', 'R1', ['out', '0'], { resistance: 1000 })],
    nets: ['in', 'out'], op: 2, dc: [1.25, 2, 3.25],
  },
  current: {
    source: 'V1 in 0 1\nVSENSE in mid 0\nR2 mid 0 1000\nB1 out 0 I=2*i(VSENSE)\nR1 out 0 1000',
    components: [component('V', 'V1', ['in', '0'], { dc: 1 }),
      component('V', 'VSENSE', ['in', 'mid'], { dc: 0 }),
      component('R', 'R2', ['mid', '0'], { resistance: 1000 }),
      component('B', 'B1', ['out', '0'], { kind: 'current', expression: '2*i(VSENSE)' }),
      component('R', 'R1', ['out', '0'], { resistance: 1000 })],
    nets: ['in', 'mid', 'out'], op: -2, dc: [-1, -2, -3],
  },
};
function request(kind: keyof typeof fixtures, analysis: NativeAnalysisV1): SimulationRequestV1 {
  const fixture = fixtures[kind];
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [],
    circuit: { nets: fixture.nets, components: structuredClone(fixture.components) }, analyses: [analysis],
  } } };
}
const op = { type: 'op' } as const;
const dc = { type: 'dc', source: 'V1', start: 0.5, stop: 1.5, step: 0.5 } as const;

describe('native behavioral sources', () => {
  it.each(['voltage', 'current'] as const)('matches text and ngspice-47 for %s OP and DC', async kind => {
    const fixture = fixtures[kind];
    for (const analysis of [op, dc]) {
      const input = request(kind, analysis);
      expect(ajv.validate(schemaId, input)).toBe(true);
      const native = await executeProtocolV1(input);
      const command = analysis.type === 'op' ? '.op' : '.dc V1 0.5 1.5 0.5';
      const text = await executeProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `${fixture.source}\n${command}` } });
      expect(native.ok).toBe(true);
      expect(text.ok).toBe(true);
      if (!native.ok || !text.ok) throw new Error(JSON.stringify({ native, text }));
      expect(native.data.analyses).toEqual(text.data.analyses);
      const result = native.data.analyses[0];
      if (result.type !== 'op' && result.type !== 'dc') throw new Error('unexpected analysis');
      const actual = result.type === 'op' ? [result.voltagesV.out] : result.voltagesV.out;
      const reference = result.type === 'op' ? [fixture.op] : fixture.dc;
      expect(actual).toHaveLength(reference.length);
      actual.forEach((value, i) => expect(Math.abs(value - reference[i]) / Math.max(1, Math.abs(reference[i]))).toBeLessThanOrEqual(1e-6));
      const inputs = result.type === 'op' ? [1] : [0.5, 1, 1.5];
      const vector = (value: number | number[]) => Array.isArray(value) ? value : [value];
      const compare = (values: number[], expected: number[]) => values.forEach((value, i) =>
        expect(Math.abs(value - expected[i]) / Math.max(1e-12, Math.abs(expected[i]))).toBeLessThanOrEqual(1e-6));
      compare(vector(result.voltagesV.in), inputs);
      if (kind === 'voltage') {
        compare(vector(result.currentsA.B1), reference.map(value => -value / 1000));
        compare(vector(result.currentsA.V1), inputs.map(() => 0));
      } else {
        compare(vector(result.voltagesV.mid), inputs);
        compare(vector(result.currentsA.V1), inputs.map(value => -value / 1000));
        compare(vector(result.currentsA.VSENSE), inputs.map(value => value / 1000));
      }
    }
  });

  it.each([
    ['missing ports', 'ports', (b: CircuitComponentV1) => { delete (b as Partial<CircuitComponentV1>).ports; }],
    ['one port', 'ports', (b: CircuitComponentV1) => { b.ports.pop(); }],
    ['invalid kind', 'params/kind', (b: CircuitComponentV1) => { b.params.kind = 'other'; }],
    ['missing expression', 'params/expression', (b: CircuitComponentV1) => { delete b.params.expression; }],
    ['malformed expression', 'params/expression', (b: CircuitComponentV1) => { b.params.expression = 'v('; }],
    ['unsupported option', 'params/tc1', (b: CircuitComponentV1) => { b.params.tc1 = 1; }],
    ['model', 'model', (b: CircuitComponentV1) => { b.model = 'foo'; }],
    ['unknown field', 'temperature', (b: CircuitComponentV1) => { Object.assign(b, { temperature: 27 }); }],
  ] as const)('rejects %s with a structured field path', async (_label, path, mutate) => {
    const input = request('voltage', op);
    if (input.input.format !== 'spice-ts') throw new Error('expected native');
    mutate(input.input.document.circuit.components[1]);
    const result = await executeProtocolV1(input);
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: `/input/document/circuit/components/1/${path}` } } });
    // Generic component schema checks structural fields; B parameter semantics are checked by the adapter.
    if (path === 'ports' && !input.input.document.circuit.components[1].ports) expect(ajv.validate(schemaId, input)).toBe(false);
  });
  it('rejects native subcircuit B sources with their field location', async () => {
    const input = request('voltage', op);
    if (input.input.format !== 'spice-ts') throw new Error('expected native');
    input.input.document.subcircuits = [{ name: 'child', ports: ['p', 'n'], components: [fixtures.voltage.components[1]] }];
    expect(await executeProtocolV1(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation', details: { path: '/input/document/subcircuits/0/components/0/type' } } });
  });
});
