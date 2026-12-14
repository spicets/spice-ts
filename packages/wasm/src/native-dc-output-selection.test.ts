import { describe, expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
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
});
