import { describe, expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { simulateProtocolV1 } from '@spice-ts/core';
import { createSpiceEngine } from './index.js';

const component = (type: string, name: string, p: string, n: string, params: Record<string, number>) => ({ type, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
const request: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: {
  format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [],
  circuit: { nets: ['in', 'out'], components: [component('V', 'V1', 'in', '0', { dc: 0 }), component('R', 'R1', 'in', 'out', { resistance: 2000 }), component('R', 'R2', 'out', '0', { resistance: 1000 })] },
  analyses: [{ type: 'dc', source: 'V1', start: 0, stop: 2, step: 1 }],
} } };

describe('native DC output selection', () => {
  it('selects voltage and current from a linear sweep', async () => {
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const full = await wasm.simulate(request, { requestId: 'full' });
      const selected = await wasm.simulate({ ...request, outputs: ['V(out)', 'I(V1)'] }, { requestId: 'selected' });
      if (!full.ok || full.data.analyses[0]?.type !== 'dc') throw new Error(JSON.stringify(full));
      expect(selected, JSON.stringify(selected)).toMatchObject({ ok: true });
      if (!selected.ok || selected.data.analyses[0]?.type !== 'dc') throw new Error(JSON.stringify(selected));
      expect(selected.data.analyses[0].voltagesV).toEqual({ out: full.data.analyses[0].voltagesV.out });
      expect(selected.data.analyses[0].currentsA).toEqual({ V1: full.data.analyses[0].currentsA.V1 });
    } finally { await wasm.close(); }
  });
  it('preserves values, coordinates and measurements across subsets and duplicate selectors', async () => {
    const measured = structuredClone(request);
    if (measured.input.format !== 'spice-ts') throw new Error('native required');
    Object.assign(measured.input.document.analyses[0]!, { measurements: [{ name: 'sample', kind: 'find', vector: 'v(out)', at: 1 }] });
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const full = await wasm.simulate(measured, { requestId: 'full' });
      const text = await wasm.simulate({ apiVersion: '1', input: { format: 'spice', source: 'V1 in 0 0\nR1 in out 2000\nR2 out 0 1000\n.dc V1 0 2 1' } }, { requestId: 'text' });
      const core = (await simulateProtocolV1(request)).analyses[0];
      if (!full.ok || !text.ok || full.data.analyses[0]?.type !== 'dc' || text.data.analyses[0]?.type !== 'dc' || core?.type !== 'dc') throw new Error(JSON.stringify({ full, text }));
      const all = full.data.analyses[0], ref = text.data.analyses[0];
      expect(Object.keys(all.voltagesV)).toEqual(['in', 'out']);
      expect(Object.keys(all.currentsA)).toEqual(['V1']);
      expect(all.measurements).toMatchObject([{ name: 'sample', value: expect.any(Number) }]);
      let voltageError = 0, currentError = 0;
      for (const [i, v] of all.axis.values.entries()) {
        voltageError = Math.max(voltageError, Math.abs(all.voltagesV.out![i]! - v / 3), Math.abs(all.voltagesV.out![i]! - ref.voltagesV.out![i]!), Math.abs(all.voltagesV.out![i]! - core.voltagesV.out![i]!));
        currentError = Math.max(currentError, Math.abs(all.currentsA.V1![i]! + v / 3000), Math.abs(all.currentsA.V1![i]! - ref.currentsA.V1![i]!), Math.abs(all.currentsA.V1![i]! - core.currentsA.V1![i]!));
      }
      console.log('native DC selection errors', JSON.stringify({ points: all.axis.values.length, voltageError, currentError }));

      expect(voltageError).toBeLessThanOrEqual(1e-10);
      expect(currentError).toBeLessThanOrEqual(1e-12);
      for (const [outputs, nodes, branches] of [
        [['i(v1)', 'V(OUT)', 'v(in)', 'v(out)'], ['in', 'out'], ['V1']],
        [['v(OUT)'], ['out'], []],
        [['i(v1)'], [], ['V1']],
      ] as const) {
        const selected = await wasm.simulate({ ...measured, outputs: [...outputs] }, { requestId: 'subset' });
        if (!selected.ok || selected.data.analyses[0]?.type !== 'dc') throw new Error(JSON.stringify(selected));
        const actual = selected.data.analyses[0];
        expect(Object.keys(actual.voltagesV)).toEqual(nodes);
        expect(Object.keys(actual.currentsA)).toEqual(branches);
        expect(actual.axis).toEqual(all.axis);
        expect(actual.measurements).toEqual(all.measurements);
        for (const key of nodes) expect(actual.voltagesV[key]).toEqual(all.voltagesV[key]);
        for (const key of branches) expect(actual.currentsA[key]).toEqual(all.currentsA[key]);
      }
    } finally { await wasm.close(); }
  });

  it.each([[['v()']], [['V(missing)']], [['I(R1)']], [['v(out)', 'v(a,b)']]])('reports stable selector errors and recovers: %j', async outputs => {
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const invalid = { ...request, outputs };
      const a = await wasm.simulate(invalid, { requestId: 'invalid' });
      const b = await wasm.simulate(invalid, { requestId: 'invalid' });
      const validation = await wasm.validate(invalid, { requestId: 'invalid' });
      expect(a).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST', phase: 'validation' } });
      if (a.ok || b.ok || validation.ok) throw new Error('expected errors');
      expect(JSON.stringify(a.error.details)).toContain(`/outputs/${outputs.length - 1}`);
      expect(a.error).toEqual(b.error);
      expect(a.error).toEqual(validation.error);
      expect(await wasm.simulate({ ...request, outputs: ['v(out)'] }, { requestId: 'valid' })).toMatchObject({ ok: true });
    } finally { await wasm.close(); }
  });

  it('selects nonlinear diode vectors without changing any point', async () => {
    const diode = structuredClone(request);
    if (diode.input.format !== 'spice-ts') throw new Error('native required');
    diode.input.document.models = [{ name: 'junction', type: 'D', params: { IS: 1e-14, N: 1, RS: 2 } }];
    diode.input.document.circuit.components[2] = { ...component('D', 'D1', 'out', '0', {}), model: 'junction' };
    const wasm = await createSpiceEngine({ backend: 'spice-ts-wasm' });
    try {
      const full = await wasm.simulate(diode, { requestId: 'full' });
      const selected = await wasm.simulate({ ...diode, outputs: ['i(v1)', 'v(OUT)'] }, { requestId: 'selected' });
      if (!full.ok || !selected.ok || full.data.analyses[0]?.type !== 'dc' || selected.data.analyses[0]?.type !== 'dc') throw new Error(JSON.stringify({ full, selected }));
      const a = full.data.analyses[0], b = selected.data.analyses[0];
      expect(b.axis).toEqual(a.axis);
      expect(b.voltagesV).toEqual({ out: a.voltagesV.out });
      expect(b.currentsA).toEqual({ V1: a.currentsA.V1 });
      console.log('native DC nonlinear selection', JSON.stringify({ points: a.axis.values.length, maxSelectedDifference: 0 }));
    } finally { await wasm.close(); }
  });
});
