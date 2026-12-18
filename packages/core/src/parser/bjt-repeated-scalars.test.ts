import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parseBJTInstance } from './bjt-parser.js';

// Self-authored MIT deck, ngspice-47 `ngspice -b`, set numdgt=15;
// op; print i(vc) i(vb). Repeated and final-only decks were both run.
// ngspice-47 tag a80f6e3e95d51534905b1f23410a951802666656:
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/parser/inp2q.c
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtparam.c
const rows = [
  ["NPN", 0.55, "AREA", 2, 3, -5.15347596173135e-05, -5.15347589896379e-07],
  ["NPN", 0.55, "AREA", 3, 2, -3.43565068548858e-05, -3.43565113259139e-07],
  ["NPN", 0.55, "M", 2, 3, -5.1534762397344e-05, -5.15347849881198e-07],
  ["NPN", 0.55, "M", 3, 2, -3.4356508264896e-05, -3.43565233254132e-07],
  ["NPN", 0.55, "TEMP", 30, 40, -4.79258041950847e-05, -4.79258058673952e-07],
  ["NPN", 0.55, "TEMP", 40, 30, -2.19274698637918e-05, -2.19274768072707e-07],
  ["NPN", 0.55, "DTEMP", 5, 10, -3.80935615243702e-05, -3.80935655857789e-07],
  ["NPN", 0.55, "DTEMP", 10, 5, -2.57379539127877e-05, -2.57379602980859e-07],
  ["NPN", 0.6, "AREA", 2, 3, -0.000356158888456058, -3.56158897879235e-06],
  ["NPN", 0.6, "AREA", 3, 2, -0.000237439259397385, -2.37439273918886e-06],
  ["NPN", 0.6, "M", 2, 3, -0.000356158891136101, -3.56158943877252e-06],
  ["NPN", 0.6, "M", 3, 2, -0.000237439260757401, -2.37439295918168e-06],
  ["NPN", 0.6, "TEMP", 30, 40, -0.000305675353715188, -3.0567536543838e-06],
  ["NPN", 0.6, "TEMP", 40, 30, -0.000148670171626103, -1.48670188619767e-06],
  ["NPN", 0.6, "DTEMP", 5, 10, -0.000247358111375738, -2.47358125487777e-06],
  ["NPN", 0.6, "DTEMP", 10, 5, -0.000172330162804927, -1.72330179240489e-06],
  ["PNP", 0.55, "AREA", 2, 3, 5.153475861731352e-05, 5.153481398963784e-07],
  ["PNP", 0.55, "AREA", 3, 2, 3.435650585488579e-05, 3.435656632591383e-07],
  ["PNP", 0.55, "M", 2, 3, 5.153475939734403e-05, 5.15349499881199e-07],
  ["PNP", 0.55, "M", 3, 2, 3.435650626489603e-05, 3.435663332541323e-07],
  ["PNP", 0.55, "TEMP", 30, 40, 4.792580319508473e-05, 4.792586086739516e-07],
  ["PNP", 0.55, "TEMP", 40, 30, 2.19274688637918e-05, 2.192753180727067e-07],
  ["PNP", 0.55, "DTEMP", 5, 10, 3.809356052437015e-05, 3.809362058577891e-07],
  ["PNP", 0.55, "DTEMP", 10, 5, 2.573795291278774e-05, 2.573801529808585e-07],
  ["PNP", 0.6, "AREA", 2, 3, 0.0003561588874560583, 3.561589578792348e-06],
  ["PNP", 0.6, "AREA", 3, 2, 0.0002374392583973847, 2.37439333918886e-06],
  ["PNP", 0.6, "M", 2, 3, 0.0003561588881361014, 3.561591238772514e-06],
  ["PNP", 0.6, "M", 3, 2, 0.0002374392587574009, 2.374394159181685e-06],
  ["PNP", 0.6, "TEMP", 30, 40, 0.0003056753527151881, 3.056754254383799e-06],
  ["PNP", 0.6, "TEMP", 40, 30, 0.0001486701706261026, 1.486702486197675e-06],
  ["PNP", 0.6, "DTEMP", 5, 10, 0.0002473581103757376, 2.473581854877764e-06],
  ["PNP", 0.6, "DTEMP", 10, 5, 0.0001723301618049274, 1.72330239240489e-06],
] as const;
const deck = (type: string, bias: number, field: string) => `BJT precedence MIT
VC c 0 ${type === 'NPN' ? 1 : -1}
VB b 0 ${type === 'NPN' ? bias : -bias}
Q1 c b 0 QM ${field}
.model QM ${type}(IS=1e-14 BF=100)
.op
.end`;

describe('BJT repeated scalar precedence (#2927)', () => {
  it.each(rows)('%s %s %s %s then %s', async (type, bias, key, first, last, vc, vb) => {
    const field = `${key}=${first} ${key}=${last}`;
    expect(parseBJTInstance(`Q1 c b 0 QM ${field}`.split(' '), 4).params).toMatchObject({ [key]: last });
    expect(() => parse(deck(type, bias, field))).not.toThrow();
    const repeated = (await simulate(deck(type, bias, field))).dc!;
    const single = (await simulate(deck(type, bias, `${key}=${last}`))).dc!;
    for (const [source, expected] of [['VC', vc], ['VB', vb]] as const) {
      for (const actual of [repeated.current(source), single.current(source)]) {
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? 1e-9 * Math.abs(expected) : 1e-12);
      }
    }
  });

  it.each(rows)('mixed syntax %s %s %s %s then %s', async (type, bias, key, first, last, vc, vb) => {
    const field = `${key}=${first} ${key} ${last}`;
    expect(parseBJTInstance(`Q1 c b 0 QM ${field}`.split(' '), 4).params).toMatchObject({ [key]: last });
    const result = (await simulate(deck(type, bias, field))).dc!;
    for (const [source, expected] of [['VC', vc], ['VB', vb]] as const) {
      expect(Math.abs(result.current(source) - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? 1e-9 * Math.abs(expected) : 1e-12);
    }
  });

  it.each(rows.filter(row => row[2] === 'AREA'))('positional AREA wins %s %s %s %s then %s', async (type, bias, _key, first, last) => {
    const field = `${first} AREA=${last}`;
    const reference = rows.find(row => row[0] === type && row[1] === bias && row[2] === 'AREA' && row[4] === first)!;
    expect(parseBJTInstance(`Q1 c b 0 QM ${field}`.split(' '), 4).params).toMatchObject({ AREA: first });
    const result = (await simulate(deck(type, bias, field))).dc!;
    for (const [source, expected] of [['VC', reference[5]], ['VB', reference[6]]] as const) {
      expect(Math.abs(result.current(source) - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-12 ? 1e-9 * Math.abs(expected) : 1e-12);
    }
  });

  it.each(['AREA', 'M', 'TEMP', 'DTEMP'])('does not hide invalid earlier %s', key => {
    for (const invalid of ['1e999', 'NaN', 'not-a-number']) {
      expect(() => parse(deck('NPN', 0.6, `${key}=${invalid} ${key}=2`))).toThrow();
    }
  });

  it.each(['AREA', 'M'])('preserves %s exponent-suffix numeric semantics', key => {
    expect(parseBJTInstance(`Q1 c b 0 QM ${key}=1e3k ${key}=2`.split(' '), 4).params).toMatchObject({ [key]: 2 });
  });

  it('preserves unknown keys and IC/OFF duplicate handling', () => {
    expect(() => parse(deck('NPN', 0.6, 'AREA=2 FOO=3'))).toThrow();
    expect(() => parse(deck('NPN', 0.6, 'IC=0.5 IC=0.6'))).toThrow();
    expect(() => parse(deck('NPN', 0.6, 'OFF OFF'))).not.toThrow();
  });
});
