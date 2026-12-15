import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { resolveNJFETParams } from './jfet.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';

type Row = { polarity: number; vst: number; vg: number; vd: number; direction: number; area: number; m: number; id: number; gm: number; gds: number };
const rows = JSON.parse(readFileSync(new URL('./jfet2-vst-oracle.json', import.meta.url), 'utf8')) as Row[];
function deck(r: Row, excitation: 'gate' | 'drain' | 'none', vst = `VST=${r.vst}`, deltaG = 0, deltaD = 0): string {
  const d = r.vd * r.direction;
  const g = r.vg + Math.min(d, 0);
  return `VST OP and AC
Vd d 0 DC ${r.polarity * d + deltaD} ${excitation === 'drain' ? 'AC 1' : ''}
Vg g 0 DC ${r.polarity * g + deltaG} ${excitation === 'gate' ? 'AC 1' : ''}
J1 d g 0 JM area=${r.area} m=${r.m}
.model JM ${r.polarity === 1 ? 'NJF' : 'PJF'} LEVEL=2 ${vst}
.op
.ac lin 1 1k 1k
.end`;
}
function near(actual: number, expected: number, context: string): void {
  expect(Math.abs(actual - expected), context).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-5 : 1e-12);
}

describe('JFET2 VST', () => {
  it('matches ngspice-47 operating current, gm and gds across reverse-biased grids', async () => {
    let maxNormalizedError = 0;
    for (const r of rows) {
      const a = await simulate(deck(r, 'gate'));
      const b = await simulate(deck(r, 'drain'));
      const gate = a.ac!.current('Vd')[0]!;
      const drain = b.ac!.current('Vd')[0]!;
      for (const [actual, reference] of [[-a.dc!.current('Vd'), r.polarity * r.id],
        [-gate.magnitude * Math.cos(gate.phase * Math.PI / 180) + r.m * 1e-12, r.gm],
        [-drain.magnitude * Math.cos(drain.phase * Math.PI / 180) - r.m * 1e-12, r.gds]]) {
        maxNormalizedError = Math.max(maxNormalizedError, Math.abs(actual! - reference!) / Math.max(Math.abs(reference!), 1e-12));
      }
      near(-a.dc!.current('Vd'), r.polarity * r.id, `${JSON.stringify(r)} id`);
      // The public terminal admittance includes the parallel drain-gate GMIN.
      // Native @j[gm]/@j[gds] report channel derivatives without it.
      const junctionGmin = r.m * 1e-12; // ngspice default GMIN times M
      near(-gate.magnitude * Math.cos(gate.phase * Math.PI / 180) + junctionGmin, r.gm, `${JSON.stringify(r)} gm`);
      near(-drain.magnitude * Math.cos(drain.phase * Math.PI / 180) - junctionGmin, r.gds, `${JSON.stringify(r)} gds`);
    }
    console.info(`JFET2 VST: ${rows.length} native cases, max normalized error ${maxNormalizedError}`);
  });
  it('agrees with central finite differences of terminal current', async () => {
    const h = 1e-5;
    for (const r of rows.filter((_, i) => i % 4 === 0)) {
      const base = await simulate(deck(r, 'gate'));
      const ac = base.ac!.current('Vd')[0]!;
      const d = await simulate(deck(r, 'drain'));
      const acD = d.ac!.current('Vd')[0]!;
      const current = async (dg: number, dd: number) => -(await simulate(deck(r, 'none', `VST=${r.vst}`, dg, dd))).dc!.current('Vd');
      const gm = (await current(h, 0) - await current(-h, 0)) / (2 * h);
      const gds = (await current(0, h) - await current(0, -h)) / (2 * h);
      const acGm = -ac.magnitude * Math.cos(ac.phase * Math.PI / 180);
      const acGds = -acD.magnitude * Math.cos(acD.phase * Math.PI / 180);
      expect(Math.abs(gm - acGm)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(acGm) * 1e-5));
      expect(Math.abs(gds - acGds)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(acGds) * 1e-5));
    }
  });
  it('runs a DC sweep for both polarities', async () => {
    for (const r of [rows[0]!, rows[144]!]) {
      const sweep = deck(r, 'none').replace('.op\n.ac lin 1 1k 1k', `.dc Vg ${-2.2 * r.polarity} ${-1.6 * r.polarity} ${0.1 * r.polarity}`);
      expect((await simulate(sweep)).dcSweep!.sweepValues.length).toBeGreaterThan(1);
    }
  });
  it('rejects invalid VST values and keeps LEVEL=1 VST unsupported', () => {
    for (const VST of [-1, Infinity, NaN]) expect(() => resolveNJFETParams({ LEVEL: 2, VST })).toThrow(InvalidCircuitError);
    expect(() => resolveNJFETParams({ LEVEL: 1, VST: 0.1 })).toThrow(UnsupportedModelParameterError);
  });
  it('preserves omitted and explicitly zero VST exactly', async () => {
    for (const r of rows.filter((_, i) => i % 17 === 0)) {
      const a = await simulate(deck(r, 'gate', ''));
      const b = await simulate(deck(r, 'gate', 'VST=0'));
      expect(a.dc!.current('Vd')).toBe(b.dc!.current('Vd'));
      expect(a.ac!.current('Vd')[0]).toEqual(b.ac!.current('Vd')[0]);
    }
  });
});
