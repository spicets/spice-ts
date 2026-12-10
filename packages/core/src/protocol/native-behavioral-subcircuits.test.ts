import { expect, it } from 'vitest';
import { executeProtocolV1 } from '../index.js';
import type { CircuitComponentV1, NativeAnalysisV1, SimulationRequestV1 } from './types.js';

// Self-authored native regression for a local behavioral voltage source.
it('accepts a behavioral voltage source in an instantiated native subcircuit', async () => {
  const component = (type: string, name: string, nets: string[], params: Record<string, string | number>) => ({ type, id: name, name, ports: nets.map((net, i) => ({ name: String(i), net })), params });
  const result = await executeProtocolV1({ apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [],
    circuit: { nets: ['in', 'out'], components: [component('V', 'V1', ['in', '0'], { dc: 1 }), component('X', 'X1', ['in', 'out'], { subcircuit: 'child' })] },
    subcircuits: [{ name: 'child', ports: ['p', 'q'], components: [component('B', 'B1', ['q', '0'], { kind: 'voltage', expression: 'v(p)*2' }), component('R', 'R1', ['q', '0'], { resistance: 1000 })] }], analyses: [{ type: 'op' }],
  } } });
  expect(result.ok, JSON.stringify(result)).toBe(true);
});

// Original self-authored deck. ngspice-47: op and dc V1 0.5 1.5 0.5,
// set numdgt=15, print v(out1) v(out2) v(cur1) v(cur2).
const deck = `.subckt child p q r
Vsense p mid 0
Rin mid 0 1000
Bv q 0 v=v(mid)*2+1
Bi r 0 i=2*i(Vsense)
Rout q 0 1000
Ri r 0 1000
.ends child
.subckt wrap p q r
Xinner p q r child
.ends wrap
V1 in1 0 1
V2 in2 0 2
X1 in1 out1 cur1 wrap
X2 in2 out2 cur2 wrap`;

const component = (type: string, name: string, nets: string[], params: Record<string, string | number>): CircuitComponentV1 => ({
  type, id: name, name, ports: nets.map((net, i) => ({ name: String(i), net })), params,
});
function request(analysis: NativeAnalysisV1): SimulationRequestV1 {
  return { apiVersion: '1', input: { format: 'spice-ts', document: {
    format: 'spice-ts', schemaVersion: '1.0', models: [],
    circuit: { nets: ['in1', 'in2', 'out1', 'out2', 'cur1', 'cur2'], components: [
      component('V', 'V1', ['in1', '0'], { dc: 1 }), component('V', 'V2', ['in2', '0'], { dc: 2 }),
      component('X', 'X1', ['in1', 'out1', 'cur1'], { subcircuit: 'wrap' }),
      component('X', 'X2', ['in2', 'out2', 'cur2'], { subcircuit: 'wrap' }),
    ] },
    subcircuits: [
      { name: 'child', ports: ['p', 'q', 'r'], components: [
        component('V', 'Vsense', ['p', 'mid'], { dc: 0 }), component('R', 'Rin', ['mid', '0'], { resistance: 1000 }),
        component('B', 'Bv', ['q', '0'], { kind: 'voltage', expression: 'v(mid)*2+1' }),
        component('B', 'Bi', ['r', '0'], { kind: 'current', expression: '2*i(Vsense)' }),
        component('R', 'Rout', ['q', '0'], { resistance: 1000 }), component('R', 'Ri', ['r', '0'], { resistance: 1000 }),
      ] },
      { name: 'wrap', ports: ['p', 'q', 'r'], components: [component('X', 'Xinner', ['p', 'q', 'r'], { subcircuit: 'child' })] },
    ], analyses: [analysis],
  } } };
}

it.each([
  [{ type: 'op' } as const, '.op', { out1: [3], out2: [5], cur1: [-2], cur2: [-4] }],
  [{ type: 'dc', source: 'V1', start: 0.5, stop: 1.5, step: 0.5 } as const, '.dc V1 0.5 1.5 0.5',
    { out1: [2, 3, 4], out2: [5, 5, 5], cur1: [-1, -2, -3], cur2: [-4, -4, -4] }],
] as const)('matches text and ngspice for nested instances with %s', async (analysis, command, expected) => {
  const native = await executeProtocolV1(request(analysis));
  const text = await executeProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `${deck}\n${command}` } });
  expect(native.ok, JSON.stringify(native)).toBe(true);
  expect(text.ok, JSON.stringify(text)).toBe(true);
  if (!native.ok || !text.ok) throw new Error('simulation failed');
  const n = native.data.analyses[0];
  const t = text.data.analyses[0];
  if ((n.type !== 'op' && n.type !== 'dc') || (t.type !== 'op' && t.type !== 'dc')) throw new Error('unexpected analysis');
  for (const [node, values] of Object.entries(expected)) {
    const vector = (v: number | number[]) => Array.isArray(v) ? v : [v];
    const actual = vector(n.voltagesV[node]);
    const textValues = vector(t.voltagesV[node]);
    expect(actual).toHaveLength(values.length);
    expect(textValues).toHaveLength(values.length);

    values.forEach((value: number, i: number) => {
      expect(Math.abs(actual[i] - value)).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(value));
      expect(Math.abs(actual[i] - textValues[i])).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(textValues[i]));
    });
  }
});

it.each([
  ['kind', (b: CircuitComponentV1) => { b.params.kind = 'other'; }, 'params/kind'],
  ['expression', (b: CircuitComponentV1) => { b.params.expression = 'v('; }, 'params/expression'],
  ['ports', (b: CircuitComponentV1) => { b.ports.pop(); }, 'ports'],
  ['unsafe ports', (b: CircuitComponentV1) => { b.ports[0].net = 'q;break'; }, 'ports'],
  ['port option', (b: CircuitComponentV1) => { Object.assign(b.ports[0], { extra: 1 }); }, 'ports'],
  ['option', (b: CircuitComponentV1) => { b.params.tc1 = 1; }, 'params/tc1'],
  ['model', (b: CircuitComponentV1) => { b.model = 'foo'; }, 'model'],
] as const)('reports subcircuit B %s field', async (_label, mutate, path) => {
  const input = request({ type: 'op' });
  if (input.input.format !== 'spice-ts') throw new Error('expected native');
  mutate(input.input.document.subcircuits[0].components[2]);
  expect(await executeProtocolV1(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation',
    details: { path: `/input/document/subcircuits/0/components/2/${path}` } } });
});

it('rejects AC for subcircuit behavioral sources', async () => {
  const input = request({ type: 'ac', variation: 'lin', points: 2, startFreq: 1, stopFreq: 2 });
  expect(await executeProtocolV1(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation',
    details: { path: '/input/document/analyses/0/type' } } });
});
