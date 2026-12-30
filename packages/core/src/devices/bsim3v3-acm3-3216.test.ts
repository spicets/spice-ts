import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { BSIM3v3 } from './bsim3v3.js';
import { UnsupportedModelParameterError } from '../errors.js';
import { Circuit } from '../circuit.js';

const reference = JSON.parse(readFileSync(new URL('../../../../benchmarks/bsim3-acm3-3216/ngspice-47.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};

describe('BSIM3 ACM3 static junction geometry', () => {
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
  it('rejects other levels and explicit version aliases', async () => {
    await expect(simulate(reference.cases[0].deck.replace('LEVEL=8', 'LEVEL=49'))).rejects.toThrow(/ACM/);
    await expect(simulate(reference.cases[0].deck.replace('3.3.0', '3.3'))).rejects.toThrow(/ACM/);
  });
  it.each(['RD=1', 'RS=1', 'RDC=1', 'RSC=1', 'RSH=1'])('rejects nonzero %s', async parameter => {
    await expect(simulate(reference.cases[0].deck.replace('RSH=0)', `RSH=0 ${parameter})`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it.each(['-1', '4', '1.5'])('rejects GEO=%s outside the supported slice', async geo => {
    await expect(simulate(reference.cases[0].deck.replace('W=2u', `W=2u GEO=${geo}`))).rejects.toThrow(/GEO/);
  });
  it.each(['GEO', 'geo', 'GeO'])('uses builder parameter %s for ACM3 drain geometry', key => {
    const circuit = new Circuit();
    circuit.addModel({ name: 'MOD', type: 'NMOS', params: { LEVEL: 8, ACM: 3, JS: 100, JSW: 2e-4, WMLT: 0.5, XW: 0.2e-6, HDIF: 0.4e-6 } });
    circuit.addMOSFET('M1', 'd', 'g', '0', 'MOD', { W: 2e-6, L: 1e-6, [key]: 1 });
    const device = circuit.compile().devices.find((item): item is BSIM3v3 => item instanceof BSIM3v3)!;
    expect(device.size.drainSatCurrent).toBeCloseTo(1.04e-10, 20);
  });
  it('keeps instance and model geometry independent', () => {
    const deck = reference.cases.find(item => item.name === 'n-w2-b0.1-0-default')!.deck
      .replace('M1 d g s b MOD L=1u W=2u GEO=0', 'M1 d g s b MOD L=1u W=2u GEO=0\nM2 d g s b MOD L=1u W=2u GEO=1\nM3 d g s b OTHER L=1u W=2u GEO=0')
      .replace('.op', '.model OTHER NMOS (LEVEL=8 ACM=3 HDIF=0.8u JS=1e-4 JSW=2e-10)\n.op');
    const devices = parse(deck).compile().devices.filter((device): device is BSIM3v3 => device instanceof BSIM3v3);
    expect(devices).toHaveLength(3);
    expect(devices[0].size.sourceSatCurrent).toBe(devices[1].size.sourceSatCurrent);
    expect(devices[0].size.drainSatCurrent).not.toBe(devices[1].size.drainSatCurrent);
    expect(devices[0].size.sourceSatCurrent).not.toBe(devices[2].size.sourceSatCurrent);
  });
});
