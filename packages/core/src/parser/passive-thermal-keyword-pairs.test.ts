import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored test deck, MIT license. The whitespace and equals forms are identical otherwise.
describe('passive thermal keyword pairs', () => {
  it('simulates a capacitor with whitespace thermal parameters', async () => {
    const deck = (parameters: string): string => `thermal pair\nV1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u ${parameters}\n.ac lin 1 1k 1k\n.end`;
    const spaced = await simulate(deck('TEMP 47 TC1 0.01'));
    const assigned = await simulate(deck('TEMP=47 TC1=0.01'));
    expect(spaced.ac!.voltage('out')[0]).toEqual(assigned.ac!.voltage('out')[0]);
  });
});
