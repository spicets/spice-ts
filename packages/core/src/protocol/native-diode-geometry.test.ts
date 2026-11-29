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
  });
});
