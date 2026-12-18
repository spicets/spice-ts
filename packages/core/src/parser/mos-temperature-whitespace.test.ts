import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';
import { parseMOSInstanceParams } from './mos-instance-parser.js';

// Self-authored MIT decks. Identical decks run with ngspice-47 -n -b, numdgt=17.
const oracle = [
  ['n', 1, 2, [-8.9098126148260586e-4, -8.0000000100999974e-4, -6.7870860236285326e-4]],
  ['n', 0.5, 1.5, [-3.0150613582503633e-4, -2.7500000050999988e-4, -2.3929259076178208e-4]],
  ['p', 1, 2, [8.82930099936577763e-4, 8.00000001009999739e-4, 6.89532475937965983e-4]],
  ['p', 0.5, 1.5, [2.97480555052022280e-4, 2.75000000509999882e-4, 2.44704527549338355e-4]],
] as const;
const deck = (param: string, polarity: 'n' | 'p' = 'n', vd = 1, vg = 2) => {
  const sign = polarity === 'n' ? 1 : -1;
  return `MOS temperature
Vd d 0 ${sign * vd}
Vg g 0 ${sign * vg}
M1 d g 0 0 NM w=20u l=2u ${param}
.model NM ${polarity.toUpperCase()}MOS(LEVEL=1 VTO=${sign * 0.7} KP=100u)
.op
.end`;
};
const current = async (text: string) => (await simulate(text)).dc!.current('Vd');
const close = (actual: number, expected: number, rel: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.abs(expected) + 1e-12);

describe('MOS temperature whitespace', () => {
  it('accepts a whitespace-separated MOS temperature in public simulation', async () => {
    close(await current(deck('temp 75')), -6.7870860236285326e-4, 1e-6);
  });

  it('matches assigned forms and native currents for both polarities and biases', async () => {
    const errors: number[] = [];
    for (const [polarity, vd, vg, expected] of oracle) {
      const results: number[] = [];
      for (const [i, temp] of [0, 27, 75].entries()) {
        const forms = [`temp ${temp}`, `temp=${temp}`, `dtemp ${temp - 27}`, `dtemp=${temp - 27}`];
        const values = await Promise.all(forms.map(param => current(deck(param, polarity, vd, vg))));
        values.forEach(value => close(value, values[0], 1e-12));
        values.forEach(value => close(value, expected[i], 1e-6));
        errors.push((values[0] - expected[i]) / Math.abs(expected[i]));
        results.push(values[0]);
        console.info(`oracle ${polarity} ${vd} ${vg} ${temp}: native=${expected[i].toPrecision(17)} spice-ts=${values[0].toPrecision(17)}`);
      }
      expect(Math.abs(results[2] - results[1])).toBeGreaterThan(1e-6);
    }
    console.info(`matched=${errors.length} max-relative=${Math.max(...errors.map(Math.abs))} rms-relative=${Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)}`);
  });

  it('honors mixed forms and TEMP precedence over DTEMP', async () => {
    const expected = await current(deck('TEMP=75'));
    for (const param of ['W 20u L=2u TEMP 75 DTEMP=0', 'W=20u L 2u DTEMP 0 TEMP=75', 'TEMP 75 DTEMP 48']) {
      close(await current(deck(param)), expected, 1e-12);
    }
  });

  it('uses MOS numeric suffix semantics for whitespace values', async () => {
    for (const [whitespace, assigned] of [['TEMP 75m5', 'TEMP=75m'], ['DTEMP +2e1m', 'DTEMP=0.02']]) {
      close(await current(deck(whitespace)), await current(deck(assigned)), 1e-12);
    }
  });

  it.each(['TEMP', 'DTEMP', 'TEMP bogus', 'DTEMP nope', 'TEMP DTEMP=3', 'DTEMP TEMP=75'])('reports structured errors for %s', param => {
    const context = `M1 d g 0 0 NM w=20u l=2u ${param}`;
    expect(() => parse(deck(param))).toThrowError(expect.objectContaining({
      code: 'PARSE_ERROR', line: 4, context, message: expect.stringContaining('M1'),
    }));
  });

  it('preserves adjacent MOS and Z parameter treatment', () => {
    expect(parseMOSInstanceParams(['M1', 'd', 'g', '0', '0', 'NM', 'W', '20u', 'L=2u', 'M', '2', 'OFF', 'THERMAL', 'IC=1', '2', '3', 'TEMP', '75'], 6))
      .toMatchObject({ W: 20 * 1e-6, L: 2e-6, M: 2, IC: 1, TEMP: 75 });
    expect(parseMOSInstanceParams(['Z1', 'd', 'g', 's', 'model', 'TEMP', '75', 'W=2u'], 5)).toEqual({ W: 2e-6 });
  });
});
