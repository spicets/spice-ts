import { expect, it } from 'vitest';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { runMonteCarlo } from './monte-carlo.js';
import { runOptimize } from './optimize.js';

const request = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', circuit: { components: [
  { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 1000 } },
], nets: ['out'] }, analyses: [{ type: 'op' }], models: [], subcircuits: [] } } } as unknown as SimulationRequestV1;
const measurement = { kind: 'at', signal: 'v(out)', analysis: 0, at: 0 };
const execute = async () => { throw Error('simulation must not run'); };

it('rejects overlapping legacy and path Monte Carlo targets before simulation', async () => {
  const tolerances = [ { element: 'R1', sigma: 0.1, distribution: 'uniform' }, { element: 'r1/params/resistance', quantity: 'path', sigma: 0, distribution: 'uniform' } ];
  await expect(runMonteCarlo({ runs: 3, seed: 1, tolerances, measurements: [measurement] }, request, execute, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
});

it('rejects overlapping component and path optimization targets before simulation', async () => {
  const parameters = [ { kind: 'component', name: 'R1', min: 1000, max: 2000 }, { kind: 'path', name: 'r1/params/resistance', min: 3000, max: 4000 } ];
  await expect(runOptimize({ parameters, objective: measurement, target: 1 }, request, execute, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
});

it.each([{}, { circuit: { components: [null] } }])('rejects malformed native structures during validation: %j', async document => {
  const malformed = { apiVersion: '1', input: { format: 'spice-ts', document } } as unknown as SimulationRequestV1;
  const tolerances = [{ element: 'R1/params/resistance', quantity: 'path', sigma: 0.1, distribution: 'uniform' }];
  await expect(runMonteCarlo({ runs: 1, seed: 1, tolerances, measurements: [measurement] }, malformed, execute, () => {})).rejects.toMatchObject({ code: 'INVALID_REQUEST', phase: 'validation' });
});
