import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { BSIM3v3 } from './bsim3v3.js';
import { UnsupportedModelParameterError } from '../errors.js';

const reference = JSON.parse(readFileSync(new URL('../../../../benchmarks/bsim3-acm2-3194/ngspice-47.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};

describe('BSIM3 ACM2 static junction geometry', () => {
  it.each(reference.cases)('$name matches native OP terminal currents', async ({ deck, currents }) => {
    const result = await simulate(deck);
    for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) {
      const actual = result.dc!.current(source);
      expect(Math.abs(actual - currents[i]), `${source}: ${actual} vs ${currents[i]}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(currents[i]));
    }
    expect(Math.abs(['VD', 'VG', 'VS', 'VB'].reduce((sum, source) => sum + result.dc!.current(source), 0))).toBeLessThan(1e-12);
  });
  it.each(reference.cases)('$name matches native DC terminal currents', async ({ sweepDeck, sweep }) => {
    const result = await simulate(sweepDeck);
    for (let index = 0; index < sweep.length; index++) {
      const sum = ['VD', 'VG', 'VS', 'VB'].reduce((total, source) => total + result.dcSweep!.current(source)[index], 0);
      expect(Math.abs(sum)).toBeLessThan(1e-12);
    }
    for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) {
      const actual = result.dcSweep!.current(source);
      expect(actual.length).toBe(sweep.length);
      sweep.forEach((point, index) => {
        expect(result.dcSweep!.sweepValues[index]).toBeCloseTo(point.voltage, 12);
        expect(Math.abs(actual[index] - point.currents[i]), `${source} at ${point.voltage}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(point.currents[i]));
      });
    }
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n'])('rejects %s', async analysis => {
    await expect(simulate(reference.cases[0].deck.replace('.op', analysis))).rejects.toThrow(/ACM/);
  });
  it('rejects older BSIM3 revisions', async () => {
    await expect(simulate(reference.cases[0].deck.replace('3.3.0', '3.2.4'))).rejects.toThrow(/ACM/);
  });
  it.each(['RD=1', 'RS=1', 'RDC=1', 'RSC=1', 'RSH=1'])('rejects nonzero %s', async parameter => {
    await expect(simulate(reference.cases[0].deck.replace('RSH=0)', `RSH=0 ${parameter})`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('isolates instance and model geometry, including explicit zero values', () => {
    const deck = reference.cases.find(item => item.name === 'n-w2-b0.25-default')!.deck
      .replace('M1 d g s b MOD L=1u W=2u', 'M1 d g s b MOD L=1u W=2u\nM2 d g s b MOD L=1u W=5u AD=0 PD=0\nM3 d g s b OTHER L=1u W=2u')
      .replace('.op', '.model OTHER NMOS (LEVEL=8 ACM=2 HDIF=0.8u JS=1e-4 JSW=2e-10)\n.op');
    const devices = parse(deck).compile().devices.filter((device): device is BSIM3v3 => device instanceof BSIM3v3);
    expect(devices).toHaveLength(3);
    expect(devices[0].size.sourceSatCurrent).not.toBe(devices[1].size.sourceSatCurrent);
    expect(devices[0].size.sourceSatCurrent).not.toBe(devices[2].size.sourceSatCurrent);
    expect(devices[1].size.drainSatCurrent).toBe(1e-14);
  });
  it.each(['n', 'p'])('%s junction finite-difference derivatives match native', async polarity => {
    for (const width of [2, 5]) for (const geometry of ['native', 'default', 'explicit', 'partial']) {
      const lower = reference.cases.find(item => item.name === `${polarity}-w${width}-b0.2499-${geometry}`)!;
      const upper = reference.cases.find(item => item.name === `${polarity}-w${width}-b0.2501-${geometry}`)!;
      const low = await simulate(lower.deck);
      const high = await simulate(upper.deck);
      for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) {
        const actual = (high.dc!.current(source) - low.dc!.current(source)) / 0.0002;
        const expected = (upper.currents[i] - lower.currents[i]) / 0.0002;
        expect(Math.abs(actual - expected), `${width} ${geometry} ${source}`).toBeLessThanOrEqual(1e-10 + 2e-5 * Math.abs(expected));
      }
    }
  });
});
