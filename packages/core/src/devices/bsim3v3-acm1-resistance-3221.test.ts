import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { bsim3SeriesResistances } from './bsim3v3-params.js';

// Self-authored MIT decks. ngspice-47, source a80f6e3e95d51534905b1f23410a951802666656.
const reference = JSON.parse(readFileSync(new URL('./bsim3v3-acm1-resistance-3221.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};

function check(actual: number[], expected: number[]) {
  for (const [i, value] of actual.entries()) {
    expect(Math.abs(value - expected[i]), `terminal ${i}: ${value} vs ${expected[i]}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(expected[i]));
  }
  expect(Math.abs(actual.reduce((a, b) => a + b, 0))).toBeLessThanOrEqual(1e-12);
}

describe('BSIM3 ACM1 static resistance ngspice parity', () => {
  it.each([
    [{ RD: 120 }, {}, 30, 0],
    [{ RS: 220 }, {}, 0, 55],
    [{ RDC: 17 }, {}, 17, 0],
    [{ RSC: 31 }, {}, 0, 31],
    [{ RSH: 45 }, {}, 0, 0],
    [{ RSH: 45 }, { NRD: 2, NRS: 0.5 }, 90, 22.5],
  ])('resolves independent series contributions', (extra, instance, drain, source) => {
    const result = bsim3SeriesResistances('M1', { LEVEL: 8, ACM: 1, LD: 0.5e-6, ...extra }, { W: 2e-6, ...instance });
    expect(result.drain).toBeCloseTo(drain, 12);
    expect(result.source).toBeCloseTo(source, 12);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n'])('rejects dynamics with resistance: %s', async analysis => {
    await expect(simulate(reference.cases[0].deck.replace('.op', analysis))).rejects.toThrow(/ACM/);
  });
  it('rejects unsupported revisions with resistance', async () => {
    await expect(simulate(reference.cases[0].deck.replace('3.3.0', '3.2.4'))).rejects.toThrow(/ACM/);
  });
  it('preserves last-assignment precedence for model and instance parameters', async () => {
    const deck = reference.cases.find(c => c.name === '1-2-3-combined')!.deck;
    const repeated = deck.replace('RD=120', 'RD=1 RD=120').replace('NRD=2', 'NRD=9 NRD=2');
    const [normal, reassigned] = await Promise.all([simulate(deck), simulate(repeated)]);
    for (const source of ['VD', 'VG', 'VS', 'VB']) {
      expect(reassigned.dc!.current(source)).toBe(normal.dc!.current(source));
    }
  });
  it.each(reference.cases)('$name OP', async ({ deck, currents }) => {
    const result = await simulate(deck);
    check(['VD', 'VG', 'VS', 'VB'].map(source => result.dc!.current(source)), currents);
  });
  it.each(reference.cases)('$name DC', async ({ sweepDeck, sweep }) => {
    const result = await simulate(sweepDeck);
    expect(result.dcSweep!.sweepValues).toHaveLength(sweep.length);
    sweep.forEach((point, index) => {
      expect(result.dcSweep!.sweepValues[index]).toBeCloseTo(point.voltage, 12);
      check(['VD', 'VG', 'VS', 'VB'].map(source => result.dcSweep!.current(source)[index]), point.currents);
    });
  });
});
