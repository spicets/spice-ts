import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { parse } from '../parser/index.js';
import { BSIM3v3 } from './bsim3v3.js';
import { UnsupportedModelParameterError } from '../errors.js';

// Self-authored deck. ngspice-47, pinned ngspice source a80f6e3e95d51534905b1f23410a951802666656.
const deck = `* ACM1 junction probe
VD d 0 0.3
VG g 0 0.9
VS s 0 0
VB b 0 0.25
M1 d g s b MOD L=1u W=2u
.model MOD NMOS (LEVEL=8 VERSION=3.3.0 ACM=1 JS=1e-4 JSW=2e-10 RD=0 RS=0 RSH=0)
.op
.end`;
const reference = JSON.parse(readFileSync(new URL('../../../../benchmarks/bsim3-acm1-3190/ngspice-47.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};

describe('BSIM3 ACM1 static junction geometry', () => {
  it.each(reference.cases)('$name matches all ngspice terminal currents', async ({ deck, currents }) => {
    const result = await simulate(deck);
    for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) {
      const actual = result.dc!.current(source);
      expect(Math.abs(actual - currents[i]), `${source}: ${actual} vs ${currents[i]}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(currents[i]));
    }
  });
  it.each(reference.cases)('$name matches all ngspice sweep currents', async ({ sweepDeck, sweep }) => {
    const result = await simulate(sweepDeck);
    for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) {
      const actual = result.dcSweep!.current(source);
      expect(actual.length).toBe(sweep.length);
      sweep.forEach((point, index) => {
        expect(result.dcSweep!.sweepValues[index]).toBeCloseTo(point.voltage, 12);
        const expected = point.currents[i];
        expect(Math.abs(actual[index] - expected), `${source} at ${point.voltage}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(expected));
      });
    }
  });
  it('matches ngspice for the source current', async () => {
    const result = await simulate(deck);
    expect(Math.abs(result.dc!.current('VS') - 3.153839723541965e-6)).toBeLessThan(1e-12 + 2e-5 * 3.153839723541965e-6);
  });
  it.each(['.ac lin 2 1k 2k', '.tran 1n 2n'])('rejects unsupported %s analysis', async analysis => {
    await expect(simulate(deck.replace('.op', analysis))).rejects.toThrow(/ACM/);
  });
  it('rejects the older revision', async () => {
    await expect(simulate(deck.replace('3.3.0', '3.2.4'))).rejects.toThrow(/ACM/);
  });
  it.each(['RD=1', 'RS=1', 'RDC=1', 'RSC=1', 'RSH=1'])('rejects nonzero %s', async parameter => {
    await expect(simulate(deck.replace('RSH=0)', `RSH=0 ${parameter})`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it.each(['ACM=2', 'ACM=11', 'ACM=-1'])('rejects %s', async parameter => {
    await expect(simulate(deck.replace('ACM=1', parameter))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
  it('uses native geometry rather than explicit AD/AS/PD/PS', () => {
    const make = (instance: string) => {
      const device = parse(deck.replace('L=1u W=2u', `L=1u W=2u ${instance}`)).compile().devices
        .find((candidate): candidate is BSIM3v3 => candidate instanceof BSIM3v3)!;
      return device;
    };
    const normal = make('');
    const explicit = make('AD=3p AS=4p PD=6u PS=7u');
    const expected = 2e-6 * normal.model.jctTempSatCurDensity + 2e-6 * normal.model.jctSidewallTempSatCurDensity;
    expect(normal.size.sourceSatCurrent).toBeCloseTo(expected, 20);
    expect(normal.size.drainSatCurrent).toBeCloseTo(expected, 20);
    expect(explicit.size.sourceSatCurrent).toBe(normal.size.sourceSatCurrent);
    expect(explicit.size.drainSatCurrent).toBe(normal.size.drainSatCurrent);
  });
  it('does not share geometry across instances on one model', () => {
    const multi = deck.replace('M1 d g s b MOD L=1u W=2u', 'M1 d g s b MOD L=1u W=2u\nM2 d g s b MOD L=1u W=5u');
    const devices = parse(multi).compile().devices.filter((candidate): candidate is BSIM3v3 => candidate instanceof BSIM3v3);
    expect(devices).toHaveLength(2);
    expect(devices[1].size.sourceSatCurrent / devices[0].size.sourceSatCurrent).toBeCloseTo(2.5, 12);
  });
  it('does not share WMLT between models', () => {
    const multi = deck.replace('M1 d g s b MOD L=1u W=2u', 'M1 d g s b MOD L=1u W=2u\nM2 d g s b OTHER L=1u W=2u')
      .replace('.op', '.model OTHER NMOS (LEVEL=8 ACM=1 JS=1e-4 JSW=2e-10 WMLT=0.5 XW=0.2u)\n.op');
    const devices = parse(multi).compile().devices.filter((candidate): candidate is BSIM3v3 => candidate instanceof BSIM3v3);
    expect(devices).toHaveLength(2);
    const [first, second] = devices;
    const expected = 1.2e-6 * 0.5 * second.model.jctTempSatCurDensity + 1.2e-6 * second.model.jctSidewallTempSatCurDensity;
    expect(second.size.sourceSatCurrent).toBeCloseTo(expected, 20);
    expect(first.size.sourceSatCurrent).not.toBe(second.size.sourceSatCurrent);
  });
  it('retains the ACM0 explicit area calculation', () => {
    const device = parse(deck.replace('ACM=1', 'ACM=0').replace('L=1u W=2u', 'L=1u W=2u AS=4p PS=7u')).compile().devices
      .find((candidate): candidate is BSIM3v3 => candidate instanceof BSIM3v3)!;
    const expected = 4e-12 * device.model.jctTempSatCurDensity + 7e-6 * device.model.jctSidewallTempSatCurDensity;
    expect(device.size.sourceSatCurrent).toBeCloseTo(expected, 24);
  });
});
