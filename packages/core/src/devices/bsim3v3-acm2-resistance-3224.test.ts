import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT decks. ngspice-47, source a80f6e3e95d51534905b1f23410a951802666656.
const reference = JSON.parse(readFileSync(new URL('./bsim3v3-acm2-resistance-3224.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};

const errors: number[] = [];
let maxKcl = 0;
function check(actual: number[], expected: number[]) {
  for (const [i, value] of actual.entries()) {
    errors.push(value - expected[i]);
    expect(Math.abs(value - expected[i]), `terminal ${i}: ${value} vs ${expected[i]}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(expected[i]));
  }
  const kcl = Math.abs(actual.reduce((a, b) => a + b, 0));
  maxKcl = Math.max(maxKcl, kcl);
  expect(kcl).toBeLessThanOrEqual(1e-12);
}

describe('BSIM3 ACM2 static resistance ngspice parity', () => {
  afterAll(() => {
    console.log(`ACM2: ${errors.length} terminal currents, max error ${Math.max(...errors.map(Math.abs))}, RMS ${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)}, max KCL ${maxKcl}`);
  });
  it('distinguishes resistance from zero in native current', () => {
    const resistive = reference.cases.find(c => c.name === '1-2-1-combined-omitted')!;
    const zero = reference.cases.find(c => c.name === '1-2-1-zero-omitted')!;
    expect(Math.abs(resistive.currents[0] - zero.currents[0])).toBeGreaterThan(1e-9);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n'])('rejects dynamics %s', async analysis => {
    await expect(simulate(reference.cases[0].deck.replace('.op', analysis))).rejects.toThrow(/ACM/);
  });
  it('rejects unsupported revisions and ACM3 resistance', async () => {
    const deck = reference.cases[0].deck;
    await expect(simulate(deck.replace('3.3.0', '3.2.4'))).rejects.toThrow(/ACM/);
    await expect(simulate(deck.replace('ACM=2', 'ACM=3'))).rejects.toThrow(/ACM/);
  });
  it.each(reference.cases)('$name OP', async ({ name, deck, currents }) => {
    const result = await simulate(deck);
    const actual = ['VD', 'VG', 'VS', 'VB'].map(source => result.dc!.current(source));
    if (name === '1-2-1-combined-omitted' || name === '-1-5-3-combined-nonzero') {
      console.log(`${name} VD spice-ts=${actual[0]} ngspice=${currents[0]}`);
    }
    check(actual, currents);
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
