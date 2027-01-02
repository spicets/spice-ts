import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { UnsupportedModelParameterError } from '../errors.js';

// Original MIT decks. ngspice-47 Modified BSD, source a80f6e3e95d51534905b1f23410a951802666656.
const reference = JSON.parse(readFileSync(new URL('./bsim3v3-acm12-3245.ngspice.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};
const sources = ['VD', 'VG', 'VS', 'VB'];

describe('BSIM3 ACM12 static junction geometry', () => {
  it.each(reference.cases)('$name OP matches ngspice', async ({ deck, currents }) => {
    const result = await simulate(deck);
    const values = sources.map(source => result.dc!.current(source));
    values.forEach((value, i) => expect(Math.abs(value - currents[i]), `${sources[i]} ${value} vs ${currents[i]}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(currents[i])));
    expect(Math.abs(values.reduce((sum, value) => sum + value, 0))).toBeLessThanOrEqual(1e-12);
  });
  it.each(reference.cases)('$name DC matches ngspice', async ({ sweepDeck, sweep }) => {
    const result = await simulate(sweepDeck);
    expect(result.dcSweep!.sweepValues.length).toBe(sweep.length);
    sweep.forEach((point, index) => {
      expect(result.dcSweep!.sweepValues[index]).toBeCloseTo(point.voltage, 12);
      const values = sources.map(source => result.dcSweep!.current(source)[index]);
      values.forEach((value, i) => expect(Math.abs(value - point.currents[i]), `${sources[i]} at ${point.voltage}: ${value} vs ${point.currents[i]}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(point.currents[i])));
      expect(Math.abs(values.reduce((sum, value) => sum + value, 0))).toBeLessThanOrEqual(1e-12);
    });
  });
  it.each(['RD=1', 'RS=1', 'RDC=1', 'RSC=1', 'RSH=1', 'CALCACM=2', 'WMLT=-1', 'HDIF=-1'])('rejects unsupported %s', async parameter => {
    await expect(simulate(reference.cases[0].deck.replace(')', ` ${parameter})`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it.each(['AD=-1p', 'AS=-1p', 'PD=-1u', 'PS=-1u'])('rejects invalid %s', async parameter => {
    await expect(simulate(reference.cases[0].deck.replace('L=1u', `L=1u ${parameter}`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('accepts quasi-static AC', async () => {
    const result = await simulate(reference.cases[0].deck.replace('.op', '.ac lin 2 1k 2k'));
    expect(result.ac!.frequencies.length).toBeGreaterThan(0);
  });
  it.each(['.tran 1n 2n', '.noise v(d) VD dec 2 1k 2k'])('rejects %s', async analysis => {
    await expect(simulate(reference.cases[0].deck.replace('.op', analysis))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('rejects unsupported revision and level', async () => {
    await expect(simulate(reference.cases[0].deck.replace('3.3.0', '3.2.4'))).rejects.toThrow(/ACM/);
    await expect(simulate(reference.cases[0].deck.replace('LEVEL=8', 'LEVEL=49'))).rejects.toThrow(/ACM/);
  });
});
