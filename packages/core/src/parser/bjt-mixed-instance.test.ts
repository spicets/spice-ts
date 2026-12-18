import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { ParseError } from '../errors.js';
import { parse } from './index.js';
import { parseBJTInstance } from './bjt-parser.js';

// Self-authored MIT decks. ngspice-47: ngspice -b, .control op and
// set numdgt=15; print i(vc) i(vb). Circuit cards are identical.
const deck = (type: string, bias: number, instance: string) => `BJT mixed instance
VC c 0 ${type === 'NPN' ? 1 : -1}
VB b 0 ${type === 'NPN' ? bias : -bias}
Q1 c b 0 QM ${instance}
.model QM ${type}(IS=1e-14 BF=100)
.op
.end`;

const oracles = [
  ["NPN", 0.55, "area=2 m 1", -3.43565068548858e-05, -3.43565113259139e-07],
  ["NPN", 0.55, "area=2 m 2", -6.87130137097716e-05, -6.87130226518277e-07],
  ["NPN", 0.55, "area=2 m 3", -0.000103069520564657, -1.03069533977742e-06],
  ["NPN", 0.55, "m=3 area 2", -0.000103069520564657, -1.03069533977742e-06],
  ["NPN", 0.55, "area=2 temp 40", -9.58516072098826e-05, -9.58515882491372e-07],
  ["NPN", 0.55, "area=2 dtemp 10", -7.61871217747628e-05, -7.61871123704597e-07],
  ["NPN", 0.55, "m=3 areab 2", -5.15347624573285e-05, -5.1534781988887e-07],
  ["NPN", 0.55, "m=3 areac 2", -5.1534762397344e-05, -5.15347849881198e-07],
  ["NPN", 0.6, "area=2 m 1", -0.000237439259397385, -2.37439273918886e-06],
  ["NPN", 0.6, "area=2 m 2", -0.000474878518794769, -4.74878547837773e-06],
  ["NPN", 0.6, "area=2 m 3", -0.000712317778192154, -7.1231782175666e-06],
  ["NPN", 0.6, "m=3 area 2", -0.000712317778192154, -7.1231782175666e-06],
  ["NPN", 0.6, "area=2 temp 40", -0.000611350706300054, -6.11350697392532e-06],
  ["NPN", 0.6, "area=2 dtemp 10", -0.000494716221527475, -4.94716222175466e-06],
  ["NPN", 0.6, "m=3 areab 2", -0.000356158891196078, -3.56158940878461e-06],
  ["NPN", 0.6, "m=3 areac 2", -0.000356158891136101, -3.56158943877252e-06],
  ["PNP", 0.55, "area=2 m 1", 3.435650585488579e-05, 3.435656632591383e-07],
  ["PNP", 0.55, "area=2 m 2", 6.871301170977157e-05, 6.871313265182766e-07],
  ["PNP", 0.55, "area=2 m 3", 0.0001030695175646571, 1.030696989777418e-06],
  ["PNP", 0.55, "m=3 area 2", 0.0001030695175646571, 1.030696989777418e-06],
  ["PNP", 0.55, "area=2 temp 40", 9.585160620988257e-05, 9.585164324913739e-07],
  ["PNP", 0.55, "area=2 dtemp 10", 7.618712077476277e-05, 7.618716737045964e-07],
  ["PNP", 0.55, "m=3 areab 2", 5.153475939734403e-05, 5.15349499881199e-07],
  ["PNP", 0.55, "m=3 areac 2", 5.153475945732846e-05, 5.153494698888709e-07],
  ["PNP", 0.6, "area=2 m 1", 0.0002374392583973847, 2.37439333918886e-06],
  ["PNP", 0.6, "area=2 m 2", 0.0004748785167947693, 4.74878667837772e-06],
  ["PNP", 0.6, "area=2 m 3", 0.000712317775192154, 7.123180017566588e-06],
  ["PNP", 0.6, "m=3 area 2", 0.000712317775192154, 7.123180017566588e-06],
  ["PNP", 0.6, "area=2 temp 40", 0.0006113507053000542, 6.113507573925321e-06],
  ["PNP", 0.6, "area=2 dtemp 10", 0.0004947162205274754, 4.947162821754662e-06],
  ["PNP", 0.6, "m=3 areab 2", 0.0003561588881361014, 3.561591238772514e-06],
  ["PNP", 0.6, "m=3 areac 2", 0.0003561588881960782, 3.561591208784617e-06],
 ] as const;

describe('BJT mixed instance parameters (#2905)', () => {
  it.each(oracles)('%s bias %s %s matches native and equals form', async (type, bias, field, vc, vb) => {
    const mixed = (await simulate(deck(type, bias, field))).dc!;
    const canonical = (await simulate(deck(type, bias, field.replace(/ (m|area|temp|dtemp|areab|areac) /i, ' $1=')))).dc!;
    for (const [source, expected] of [['VC', vc], ['VB', vb]] as const) {
      const actual = mixed.current(source);
      const reference = canonical.current(source);
      expect(Math.abs(actual - reference)).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(reference));
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-12 + 1e-5 * Math.abs(expected));
    }
  });

  it.each(['NPN', 'PNP'])('changes both currents for each M in %s', async type => {
    const currents = await Promise.all([1, 2, 3].map(async m => (await simulate(deck(type, 0.6, `area=2 m ${m}`))).dc!));
    for (const source of ['VC', 'VB']) {
      expect(Math.abs(currents[1].current(source) - currents[0].current(source))).toBeGreaterThan(1e-8);
      expect(Math.abs(currents[2].current(source) - currents[1].current(source))).toBeGreaterThan(1e-8);
    }
  });

  it.each([
    'area=2 m', 'area=2 m NaN', 'area=2 m 1e999', 'area=2 m 0',
    'm=3 area nope', 'm=3 temp Infinity', 'm=3 dtemp 1e999',
    'm=3 unknown 2', 'm=3 area m=2', 'area=2 m 3 extra',
    'OFF m 3', 'OFF=1 m 3', 'area=2 IC 0.6',
  ])('rejects malformed or unanchored %s with source context', field => {
    let error: unknown;
    try { parse(deck('NPN', 0.6, field)); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(ParseError);
    expect(error).toMatchObject({ line: 4, context: `Q1 c b 0 QM ${field}` });
  });

  it('preserves terminal and numeric-model disambiguation, positional area, OFF, IC and scaling', () => {
    const parseCard = (card: string) => parseBJTInstance(card.split(' '), 4);
    expect(parseCard('Q1 c b 0 QM area=2 m 3')).toMatchObject({ modelName: 'QM', params: { AREA: 2, M: 3 } });
    expect(parseCard('Q1 c b 0 s QM m=3 area 2')).toMatchObject({ substrate: 's', modelName: 'QM', params: { M: 3, AREA: 2 } });
    expect(parseCard('Q1 c b 0 s t QM m=3 area 2')).toMatchObject({ substrate: 's', thermal: 't', modelName: 'QM' });
    expect(parseCard('Q1 c b 0 0 2 m=3 area 2')).toMatchObject({ substrate: '0', modelName: '2', params: { M: 3, AREA: 2 } });
    expect(parseCard('Q1 c b 0 2N3904 2 OFF m=1e1k temp 40 IC=0.5,1')).toMatchObject({ modelName: '2N3904', params: { AREA: 2, M: 10000, TEMP: 40, ICVBE: 0.5, ICVCE: 1 } });
  });
});
