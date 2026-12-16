import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { MNAAssembler } from '../mna/assembler.js';
import { JFET } from './jfet.js';
import { readFileSync } from 'node:fs';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { resolveNJFETParams } from './jfet.js';

type Row = { level: number; p: 1 | -1; vd: number; vg: number; scale: string; expected: number[] };
const rows = JSON.parse(readFileSync(new URL('./jfet-forward-junction-oracle.json', import.meta.url), 'utf8')) as Row[];

function recordLoss(losses: string[], row: Row, actual: number, quantity: number, error: number, relative: number) {
  const expected = row.expected[quantity]!;
  if (!Number.isFinite(actual) || !Number.isFinite(error) || error > (Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-5 : 1e-12)) {
    losses.push(JSON.stringify({ row, actual: Number.isFinite(actual) ? actual : String(actual), quantity, relative: Number.isFinite(relative) ? relative : String(relative) }));
  }
}

function stamp(vg: number, vd: number) {
  const a = new MNAAssembler(2, 0);
  a.solution[0] = vd;
  a.solution[1] = vg;
  new JFET('J1', [0, 1, -1], { LEVEL: 2, XI: 5 }, 1).stamp(a.getStampContext());
  return { current: a.G.get(0, 0) * vd + a.G.get(0, 1) * vg - a.b[0], gm: a.G.get(0, 1) };
}

describe('JFET forward junction', () => {
  it('records the oracle provenance', () => {
    const receipt = readFileSync(new URL('./jfet-forward-junction-receipt.md', import.meta.url), 'utf8');
    expect(receipt).toContain('https://github.com/ngspice/ngspice/tree/ngspice-47');
    expect(receipt).toContain('licensed under MIT');
  });
  it('matches the repeated ngspice-47 MXI=0 operating point', async () => {
    const result = await simulate(`JFET forward junction\nVd d 0 -2\nVg g 0 -0.5\nJ1 d g 0 JM\n.model JM NJF LEVEL=2 XI=5 CGS=0 CGD=0\n.op\n.end`);
    expect(result.dc!.current('Vd')).toBeCloseTo(44708.16872643647, 2);
  });
  it('stamps the derivative of forward current above exponent 40', () => {
    const h = 1e-5;
    const derivative = (stamp(-0.5 + h, -2).current - stamp(-0.5 - h, -2).current) / (2 * h);
    expect(Math.abs(stamp(-0.5, -2).gm - derivative) / Math.abs(derivative)).toBeLessThan(1e-4);
  });
  it('records nonfinite oracle values as losses', () => {
    const losses: string[] = [];
    recordLoss(losses, rows[0]!, NaN, 0, NaN, NaN);
    recordLoss(losses, rows[0]!, 1, 1, NaN, NaN);
    expect(losses).toHaveLength(2);
    expect(losses[0]).toContain('"actual":"NaN"');
  });
  it('matches ngspice OP and AC derivatives across polarities, levels, directions and scaling', async () => {
    let max = 0;
    let sum = 0;
    let count = 0;
    const losses: string[] = [];
    for (const row of rows) {
      const { level, p, vg, vd, scale, expected } = row;
      const deck = (gate: number, drain: number, analysis: string) => `JFET forward junction oracle\nVd d 0 DC ${p * vd} AC ${drain}\nVg g 0 DC ${p * vg} AC ${gate}\nJ1 d g 0 JM ${scale}\n.model JM ${p === 1 ? 'NJF' : 'PJF'} LEVEL=${level} ${level === 2 ? 'XI=5' : ''} CGS=0 CGD=0\n${analysis}\n.end`;
      const op = await simulate(deck(0, 0, '.op'));
      const acg = await simulate(deck(1, 0, '.ac lin 1 1k 1k'));
      const acd = await simulate(deck(0, 1, '.ac lin 1 1k 1k'));
      const real = (v: { magnitude: number; phase: number }) => v.magnitude * Math.cos(v.phase * Math.PI / 180);
      const actual = [op.dc!.current('Vd'), real(acg.ac!.current('Vd')[0]!), real(acd.ac!.current('Vd')[0]!)];
      for (let i = 0; i < actual.length; i++) {
        const error = Math.abs(actual[i]! - expected[i]!);
        const relative = error / Math.max(Math.abs(expected[i]!), 1e-12);
        max = Math.max(max, relative);
        sum += relative * relative;
        count++;
        recordLoss(losses, row, actual[i]!, i, error, relative);
      }
    }
    console.info(`JFET oracle: ${count} quantities, max relative ${max}, RMS relative ${Math.sqrt(sum / count)}`);
    expect(losses).toEqual([]);
  }, 120000);
  it('retains explicit MXI rejection and rejects nonfinite junction stamps', () => {
    expect(() => resolveNJFETParams({ LEVEL: 2, MXI: 0 })).toThrow(UnsupportedModelParameterError);
    expect(() => stamp(1e308, -2)).toThrow(InvalidCircuitError);
  });
  it('agrees with central differences away from the exponential boundary', () => {
    for (const row of rows.filter(r => Math.abs((r.vd > 0 ? r.vg : r.vg - r.vd) - 1.0346) > 0.01)) {
      const { p, level, scale } = row;
      const sample = (vg: number, vd: number) => {
        const a = new MNAAssembler(2, 0);
        a.solution[0] = vd;
        a.solution[1] = vg;
        new JFET('J1', [0, 1, -1], { LEVEL: level, ...(level === 2 ? { XI: 5 } : {}) }, p,
          scale ? { AREA: 2, M: 3 } : {}).stamp(a.getStampContext());
        return { current: a.G.get(0, 0) * vd + a.G.get(0, 1) * vg - a.b[0], gm: a.G.get(0, 1), gds: a.G.get(0, 0) };
      };
      const vg = p * row.vg, vd = p * row.vd, h = 1e-5;
      const value = sample(vg, vd);
      const dg = (sample(vg + h, vd).current - sample(vg - h, vd).current) / (2 * h);
      const dd = (sample(vg, vd + h).current - sample(vg, vd - h).current) / (2 * h);
      expect(Math.abs(value.gm - dg), JSON.stringify(row)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(dg) * 1e-4));
      expect(Math.abs(value.gds - dd), JSON.stringify(row)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(dd) * 1e-4));
    }
  });
});
