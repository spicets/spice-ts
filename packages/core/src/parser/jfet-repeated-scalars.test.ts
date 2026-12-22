import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { ParseError } from '../errors.js';

it('uses the last JFET AREA assignment in a public operating point', async () => {
  const deck = `JFET repeated area
Vd d 0 1
Vg g 0 0
J1 d g 0 JM AREA=2 AREA=3
.model JM NJF(VTO=-2 BETA=1m)
.op
.end
`;
  const current = (await simulate(deck)).dc!.current('Vd');
  expect(Math.abs(current - -0.009)).toBeLessThanOrEqual(9e-12);
});

// Original MIT-licensed synthetic decks. ngspice-47, identical repeated and
// final-only decks, `ngspice -b`, .control `set numdgt=17; op; print i(Vd)`.
// Native parser: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inp2j.c
// Native device: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/jfet/jfetpar.c
const cases = [
  ['AREA', 2, 3, -0.008591810338423963, -0.006555551289996711],
  ['AREA', 3, 2, -0.005727873559282641, -0.0043703675274978085],
  ['M', 2, 3, -0.008591810340423962, -0.006555551294996712],
  ['M', 3, 2, -0.005727873560282641, -0.004370367529997809],
  ['TEMP', 25, 75, -0.0025551759184190637, -0.002039030385350379],
  ['TEMP', 75, 25, -0.0030221560836464706, -0.0022605727523214493],
  ['DTEMP', -15, 35, -0.0025551759184190637, -0.002039030385350379],
  ['DTEMP', 35, -15, -0.0030221560836464706, -0.0022605727523214493],
] as const;

function oracleDeck(type: 'NJF' | 'PJF', bias: number, params: string): string {
  const sign = type === 'NJF' ? 1 : -1;
  return `JFET repeat oracle
Vd d 0 ${sign * (bias === 0 ? 1 : 2)}
Vg g 0 ${sign * (bias === 0 ? 0 : -0.5)}
J1 d g 0 JM ${params}
.model JM ${type} VTO=-2 BETA=1m TCV=0.002 BEX=-1.5
.temp 40
.op
.end
`;
}

for (const type of ['NJF', 'PJF'] as const) {
  for (const bias of [0, 1] as const) {
    it.each(cases.slice(0, 2))(`${type} bias ${bias} positional AREA %s %s %s`, async (_key, first, last) => {
      const positional = oracleDeck(type, bias, `${first} AREA=${last}`);
      const expected = oracleDeck(type, bias, `AREA=${first}`);
      expect(parse(positional).toNetlist()).toContain(`AREA=${first}`);
      expect((await simulate(positional)).dc!.current('Vd')).toBe((await simulate(expected)).dc!.current('Vd'));
    });
    it.each(cases)(`${type} bias ${bias} %s %s then %s`, async (key, first, last, i0, i1) => {
      const repeated = oracleDeck(type, bias, `${key}=${first} ${key}=${last}`);
      const final = oracleDeck(type, bias, `${key}=${last}`);
      const expected = (type === 'NJF' ? 1 : -1) * (bias === 0 ? i0 : i1);
      expect(parse(repeated).toNetlist()).toMatch(new RegExp(`\\b${key}=${last}\\b`, 'i'));
      for (const source of [repeated, final, oracleDeck(type, bias, `${key} ${first} ${key} ${last}`)]) {
        const actual = (await simulate(source)).dc!.current('Vd');
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual((Math.abs(expected) > 1e-12 ? Math.abs(expected) * 1e-9 : 1e-12));
      }
    });
  }
}

it.each([
  ['AREA 2 AREA=3', 'AREA=3'], ['2 AREA=3', 'AREA=2'],
  ['M=2 M 3', 'M=3'], ['TEMP 25 TEMP=75', 'TEMP=75'],
  ['DTEMP=-15 DTEMP 35', 'DTEMP=35'],
])('accepts mixed and positional forms %s', async (repeated, final) => {
  const a = oracleDeck('NJF', 0, repeated);
  const b = oracleDeck('NJF', 0, final);
  expect(parse(a).toNetlist()).toContain(final);
  expect((await simulate(a)).dc!.current('Vd')).toBe((await simulate(b)).dc!.current('Vd'));
});

it.each(['AREA', 'M', 'TEMP', 'DTEMP'])('validates every %s assignment', key => {
  for (const value of ['nope', '1e999']) {
    expect(() => parse(oracleDeck('NJF', 0, `${key}=${value} ${key}=3`))).toThrow(ParseError);
  }
});
