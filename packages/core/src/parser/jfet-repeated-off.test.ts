import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (instance: string, polarity = 1, bias = 1, analysis = '.op') => `JFET repeated OFF
VD d 0 ${polarity * bias}
VG g 0 0
J1 d g 0 JM ${instance}
.model JM ${polarity === 1 ? 'NJF' : 'PJF'}(VTO=-2 BETA=1m)
${analysis}
.end`;

const closeCurrent = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected));
};

// Identical decks run with ngspice-47, see jfet-repeated-off-evidence.md.
const references = [
  { polarity: 1, currents: [-1.75000000051000e-3, -3.00000000101000e-3, -4.00000000201000e-3] },
  { polarity: -1, currents: [1.750000000509998e-3, 3.000000001010000e-3, 4.000000002010000e-3] },
];

describe('JFET repeated OFF', () => {
  for (const { polarity, currents } of references) {
    for (const [index, bias] of [0.5, 1, 2].entries()) {
      it(`matches native OP at polarity ${polarity}, drain ${bias}`, async () => {
        const single = (await simulate(deck('OFF', polarity, bias))).dc!.current('VD');
        closeCurrent(single, currents[index]);
        for (const flags of ['OFF OFF', 'off OFF OfF']) {
          const actual = (await simulate(deck(flags, polarity, bias))).dc!.current('VD');
          closeCurrent(actual, single);
          closeCurrent(actual, currents[index]);
          expect(Math.abs(actual)).toBeGreaterThan(1e-4);
        }
      });
    }
    it(`matches native and single OFF through DC sweep at polarity ${polarity}`, async () => {
      const analysis = `.dc VD ${polarity * 0.5} ${polarity * 2} ${polarity * 0.5}`;
      const single = (await simulate(deck('OFF', polarity, 1, analysis))).dcSweep!.current('VD');
      for (const flags of ['OFF OFF', 'off OFF OfF']) {
        const actual = (await simulate(deck(flags, polarity, 1, analysis))).dcSweep!.current('VD');
        expect(actual.length).toBe(single.length);
        for (let i = 0; i < single.length; i++) closeCurrent(actual[i], single[i]);
        for (const [index, position] of [0, 1, 3].entries()) closeCurrent(actual[position], currents[index]);
      }
    });
  }
  it('preserves scalar and IC fields and round-trips interspersed flags', () => {
    const source = deck('AREA=2 off M=3 OFF TEMP=40 DTEMP=5 oFf IC=1,-1');
    const serialized = parse(source).toNetlist();
    expect(serialized).toMatch(/AREA=2\b/i);
    expect(serialized).toMatch(/M=3\b/i);
    expect(serialized).toMatch(/TEMP=40\b/i);
    expect(serialized).toMatch(/DTEMP=5\b/i);
    expect(serialized).toMatch(/IC=1,-1\b/i);
    expect(serialized.match(/\bOFF\b/gi)).toHaveLength(1);
    expect(parse(serialized).toNetlist()).toBe(serialized);
  });
  it('simulates interspersed flags like a single flag with the same fields', async () => {
    const fields = 'AREA=2 M=3 TEMP=40 DTEMP=5 IC=1,-1';
    const single = (await simulate(deck(`OFF ${fields}`))).dc!.current('VD');
    const repeated = (await simulate(deck('AREA=2 off M=3 OFF TEMP=40 DTEMP=5 oFf IC=1,-1'))).dc!.current('VD');
    closeCurrent(repeated, single);
    expect(Math.abs(repeated)).toBeGreaterThan(1e-4);
  });
  it.each(['OFF=0', 'OFF=1', 'OFF BOGUS'])('rejects %s with context', instance => {
    expect(() => parse(deck(instance))).toThrow(ParseError);
    expect(() => parse(deck(instance))).toThrow(/Unsupported JFET instance parameter.*J1 d g 0 JM/is);
  });
});
