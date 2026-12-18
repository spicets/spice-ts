import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored synthetic decks, MIT.
const deck = (polarity: number, ic: string) => `JFET IC transient
V1 v 0 ${polarity * 5}
R1 v d 1k
RG g 0 10k
J1 d g 0 JM AREA=1 ${ic}
.model JM ${polarity === 1 ? 'NJF' : 'PJF'} CGS=1n CGD=0.5n
.tran 0.1u 10u uic
.end`;

describe('JFET whitespace initial conditions', () => {
  it('simulates a two-value whitespace vector like the assigned form', async () => {
    const spaced = await simulate(deck(1, 'IC 2,-1'));
    const assigned = await simulate(deck(1, 'IC=2,-1'));
    expect(Array.from(spaced.transient!.voltage('g'))).toEqual(Array.from(assigned.transient!.voltage('g')));
  });
});
