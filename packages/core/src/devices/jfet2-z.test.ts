import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { MNAAssembler } from '../mna/assembler.js';
import { JFET } from './jfet.js';
import { DEVICE_GMIN } from './device.js';

type Oracle = { polarity: 1 | -1; z: number; vg: number; vd: number; current: number; gm: number; gds: number };
const oracle = JSON.parse(readFileSync(new URL('./jfet2-z-oracle.json', import.meta.url), 'utf8')) as Oracle[];
const sweeps = JSON.parse(readFileSync(new URL('./jfet2-z-sweeps.json', import.meta.url), 'utf8')) as { polarity: 1 | -1; z: number; current: number[] }[];

function deck(p: 1 | -1, z: number | undefined, vg: number, vd: number, analysis = '.op'): string {
  return `JFET2 Z\nVd d 0 ${p * vd}\nVg g 0 ${p * vg}\nJ1 d g 0 jm\n.model jm ${p === 1 ? 'NJF' : 'PJF'}(LEVEL=2 VTO=-2 BETA=2.5m${z === undefined ? '' : ` Z=${z}`})\n${analysis}\n.end`;
}
function close(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected) * 1e-5));
}
function stamp(row: Oracle, vg = row.vg, vd = row.vd) {
  const a = new MNAAssembler(2, 0);
  a.solution[0] = row.polarity * vd;
  a.solution[1] = row.polarity * vg;
  new JFET('J1', [0, 1, -1], { LEVEL: 2, VTO: -2, BETA: 0.0025, Z: row.z }, row.polarity).stamp(a.getStampContext());
  return { current: a.G.get(0, 0) * a.solution[0] + a.G.get(0, 1) * a.solution[1] - a.b[0], gm: a.G.get(0, 1), gds: a.G.get(0, 0) };
}

describe('JFET2 Z transition shape', () => {
  it('accepts Z=2 and matches the ngspice-47 operating point', async () => {
    const result = await simulate(deck(1, 2, -0.5, 1));
    close(result.dc!.current('Vd'), -4.61982e-3);
  });
  it.each(oracle)('matches native OP and derivatives for $polarity $z $vg $vd', async row => {
    const result = await simulate(deck(row.polarity, row.z, row.vg, row.vd));
    close(result.dc!.current('Vd'), row.current);
    const actual = stamp(row);
    close(actual.gm, row.gm);
    // The stamped drain diagonal includes the gate-drain gmin; native @j1[gds] does not.
    close(actual.gds - DEVICE_GMIN, row.gds);
    const h = 1e-5;
    close(actual.gm, (stamp(row, row.vg + h).current - stamp(row, row.vg - h).current) / (2 * h * row.polarity));
    close(actual.gds, (stamp(row, row.vg, row.vd + h).current - stamp(row, row.vg, row.vd - h).current) / (2 * h * row.polarity));
  });
  it.each([1, -1] as const)('omitted Z equals Z=1 for polarity %i', async p => {
    const omitted = await simulate(deck(p, undefined, -0.5, 1));
    const explicit = await simulate(deck(p, 1, -0.5, 1));
    expect(omitted.dc!.current('Vd')).toBe(explicit.dc!.current('Vd'));
  });
  it.each([1, -1] as const)('matches native DC sweep at fixed gate for polarity %i', async p => {
    for (const z of [0.5, 1, 2]) {
      const result = await simulate(deck(p, z, -0.5, 0, `.dc Vd ${p * 0.2} ${p * 4} ${p * 0.2}`));
      const currents = result.dcSweep!.current('Vd');
      const expected = sweeps.find(row => row.polarity === p && row.z === z)!.current;
      expect(currents).toHaveLength(expected.length);
      expected.forEach((value, i) => close(currents[i], value));
    }
  });
});
