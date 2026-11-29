import { describe, expect, it } from 'vitest';
import { executeProtocolV1 } from './envelopes.js';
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
});
