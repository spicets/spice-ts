import { describe, expect, it } from 'vitest';
import { ParseError } from '../errors.js';
import { simulate } from '../simulate.js';
import { parseBJTInstance } from './bjt-parser.js';
import { parse } from './index.js';

// Self-authored MIT fixture. ngspice-47, `set numdgt=17; op; print
// @q1[areab] @q1[areac] i(VC) i(VB)`, identical cards and default options.
// ngspice BJT implementation, BSD-3-Clause:
// https://github.com/imr/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjt.c
const deck = (parameters: string, type: 'NPN' | 'PNP', vc: number, vb: number) => `Repeated BJT junction area
VC c 0 ${vc}
VB b 0 ${vb}
Q1 c b 0 qm ${parameters}
.model qm ${type}(IS=1e-14 BF=100 ISE=1e-12 ISC=1e-12)
.op
.end`;

// Columns are repeated syntax, equivalent final-only syntax, AREAB, AREAC,
// and native current columns selected below. AREAC is inactive in vertical NPN;
// AREAB is inactive in PNP. Both assignment orders are still checked explicitly.
const variants = [
  ['AREAB=2 AREAB=3', 'AREAB=3', 3, 1, 0],
  ['AREAB=3 AREAB=2', 'AREAB=2', 2, 1, 1],
  ['AREAC=2 AREAC=4', 'AREAC=4', 1, 4, 2],
  ['AREAC=4 AREAC=2', 'AREAC=2', 1, 2, 3],
  ['AREAB=2 AREAB=3 AREAC=2 AREAC=4', 'AREAB=3 AREAC=4', 3, 4, 4],
  ['AREAB=3 AREAB=2 AREAC=4 AREAC=2', 'AREAB=2 AREAC=2', 2, 2, 5],
] as const;

const cases = [
  ['NPN', 0.1, 0.6, [
    [-1.0375858973737953e-4, -1.3895495693504394e-5], [-1.0874560267782273e-4, -1.139410679227743e-5],
    [-1.1373261561826452e-4, -8.89271789105181e-6], [-1.1373261561826452e-4, -8.89271789105181e-6],
    [-1.0375858973737953e-4, -1.3895495693504394e-5], [-1.0874560267782273e-4, -1.139410679227743e-5],
  ]],
  ['NPN', 0.2, 0.65, [
    [-8.183004170855849e-4, -2.8183560160146127e-5], [-8.190257328291593e-4, -2.781790420619861e-5],
    [-8.197510485727282e-4, -2.7452248252247617e-5], [-8.197510485727282e-4, -2.7452248252247617e-5],
    [-8.183004170855849e-4, -2.8183560160146127e-5], [-8.190257328291593e-4, -2.781790420619861e-5],
  ]],
  ['PNP', -0.1, -0.6, [
    [1.1373261551826452e-4, 8.892718491051806e-6], [1.1373261551826452e-4, 8.892718491051806e-6],
    [9.877157669693723e-5, 1.6396885194730474e-5], [1.0874560257782273e-4, 1.1394107392277433e-5],
    [9.877157669693723e-5, 1.6396885194730474e-5], [1.0874560257782273e-4, 1.1394107392277433e-5],
  ]],
  ['PNP', -0.2, -0.65, [
    [8.197510483727282e-4, 2.7452248902247616e-5], [8.197510483727282e-4, 2.7452248902247616e-5],
    [8.175751011420151e-4, 2.8549216764093637e-5], [8.190257326291593e-4, 2.78179048561986e-5],
    [8.175751011420151e-4, 2.8549216764093637e-5], [8.190257326291593e-4, 2.78179048561986e-5],
  ]],
] as const;

describe('repeated BJT junction areas (#2938)', () => {
  it.each(cases)('%s at collector %s and base %s matches native and final-only decks', async (type, vc, vb, references) => {
    for (const [repeated, final, areab, areac, index] of variants) {
      const params = parseBJTInstance(`Q1 c b 0 qm ${repeated}`.split(' '), 1).params!;
      expect(params.AREAB ?? 1).toBe(areab);
      expect(params.AREAC ?? 1).toBe(areac);
      const netlist = deck(repeated, type, vc, vb);
      expect(() => parse(netlist).compile()).not.toThrow();
      const actual = await simulate(netlist);
      const equivalent = await simulate(deck(final, type, vc, vb));
      for (const [branch, native] of [['VC', references[index][0]], ['VB', references[index][1]]] as const) {
        const value = actual.dc!.current(branch);
        expect(Math.abs(native)).toBeGreaterThan(1e-12);
        expect(value).toBe(equivalent.dc!.current(branch));
        expect(Math.abs(value - native)).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(native));
      }
    }
  });

  it.each(['AREAB', 'AREAC'])('rejects every invalid %s assignment', key => {
    for (const invalid of ['0', '-1', '1e999', 'NaN', '1k5!']) {
      for (const params of [`${key}=${invalid} ${key}=2`, `${key}=2 ${key}=${invalid}`]) {
        expect(() => parse(deck(params, 'NPN', 0.1, 0.6))).toThrow(ParseError);
      }
    }
  });

  it('preserves positional AREA and unrelated parameter policies', () => {
    const card = (tail: string) => `Q1 c b 0 qm ${tail}`.split(' ');
    expect(parseBJTInstance(card('5 AREA=7 AREAB=2 AREAB=3 AREAC=4 AREAC=2'), 1).params)
      .toMatchObject({ AREA: 5, AREAB: 3, AREAC: 2 });
    expect(() => parseBJTInstance(card('AREAB=2 AREAB=3 IC=0.1 IC=0.2'), 1)).toThrow('Duplicate BJT instance parameter');
    expect(() => parseBJTInstance(card('AREAC=2 AREAC=3 OFF OFF'), 1)).not.toThrow();
    expect(() => parseBJTInstance(card('AREAC=2 AREAC=3 OFF=2'), 1)).toThrow();
    expect(() => parseBJTInstance(card('AREAB=2 AREAB=3 UNKNOWN=1'), 1)).toThrow('Unsupported BJT instance parameter');
  });
});
