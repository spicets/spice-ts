import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

// Self-authored MIT decks, ngspice-47: ngspice -n -b <deck>, numdgt=17.
const geometries = [
  { pairs: 'NRD 2 NRS 3 AD 1p AS 2p PD 3u PS 4u', assigned: 'NRD=2 NRS=3 AD=1p AS=2p PD=3u PS=4u', op: 6.5201818987249748e-4, sweep: [3.8098713980805332e-4, 5.3176204550653557e-4, 6.5201818986861061e-4], ac: 5.3782552862491135e-8 },
  { pairs: 'AD 4p PS 8u NRS 1 PD 6u AS 3p NRD 4', assigned: 'AD=4p PS=8u NRS=1 PD=6u AS=3p NRD=4', op: 7.1253485679894399e-4, sweep: [3.9565129320883493e-4, 5.6536365251934556e-4, 7.1253485683400318e-4], ac: 1.1573190130594280e-7 },
];
function deck(pol: 'N' | 'P', params: string): string {
  const sign = pol === 'N' ? 1 : -1;
  return `MOS geometry
Vd d 0 ${sign}
Vg g 0 ${2 * sign}
Vb b 0 0 AC 1
M1 d g 0 b NM L=1u W=10u ${params}
.model NM ${pol}MOS(LEVEL=1 VTO=${sign * 0.5} KP=100u RSH=100 CJ=1m CJSW=1n PB=0.8 MJ=0.5 MJSW=0.33)
.options reltol=1e-8 abstol=1e-14 vntol=1e-8
.op
.dc Vd ${sign * 0.5} ${sign} ${sign * 0.25}
.ac lin 1 1Meg 1Meg
.control
set numdgt=17
op
print i(vd)
dc Vd ${sign * 0.5} ${sign} ${sign * 0.25}
print i(vd)
ac lin 1 1Meg 1Meg
print i(vb)
quit
.endc
.end
`;
}
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-10 + 1e-5 * Math.abs(expected));
const imaginary = (v: { magnitude: number; phase: number }) => v.magnitude * Math.sin(v.phase * Math.PI / 180);

describe('MOS geometry keyword pairs', () => {
  it.each(['N', 'P'] as const)('matches assigned forms and ngspice OP, DC and junction AC for %sMOS', async pol => {
    const sign = pol === 'N' ? -1 : 1;
    const errors: number[] = [];
    for (const g of geometries) {
      const a = await simulate(deck(pol, g.pairs));
      const b = await simulate(deck(pol, g.assigned));
      const op = a.dc!.current('Vd');
      const sweep = a.dcSweep!.current('Vd');
      const ac = imaginary(a.ac!.current('Vb')[0]);
      expect(op).toBe(b.dc!.current('Vd'));
      expect(sweep).toEqual(b.dcSweep!.current('Vd'));
      expect(ac).toBe(imaginary(b.ac!.current('Vb')[0]));
      close(op, sign * g.op);
      sweep.forEach((value, i) => close(value, sign * g.sweep[i]));
      expect(Math.abs(ac + g.ac)).toBeLessThanOrEqual(1e-6 * g.ac);
      const points: [number, number][] = [[op, sign * g.op], ...Array.from(sweep, (v, i): [number, number] => [v, sign * g.sweep[i]]), [ac, -g.ac]];
      for (const [actual, expected] of points) {
        errors.push((actual - expected) / Math.abs(expected));
        console.info(`${pol} native=${expected} spice-ts=${actual}`);
      }
    }
    console.info(`${pol} matched=${errors.length} max-relative=${Math.max(...errors.map(Math.abs))} rms-relative=${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)}`);
  });

  it('uses the geometry-dependent RSH resistance', async () => {
    const withResistance = (await simulate(deck('N', geometries[0].pairs))).dc!.current('Vd');
    const without = (await simulate(deck('N', 'NRD=0 NRS=0 AD=1p AS=2p PD=3u PS=4u'))).dc!.current('Vd');
    expect(Math.abs(withResistance - without)).toBeGreaterThan(1e-5);
  });

  it.each(['NRD', 'NRS'])('uses %s series squares', async key => {
    const baseline = (await simulate(deck('N', 'NRD=0 NRS=0'))).dc!.current('Vd');
    const changed = (await simulate(deck('N', `${key} 3`))).dc!.current('Vd');
    expect(Math.abs(changed - baseline)).toBeGreaterThan(1e-5);
  });

  it.each(['AD', 'AS', 'PD', 'PS'])('uses %s in junction AC capacitance', async key => {
    const baseline = imaginary((await simulate(deck('N', 'AD=0 AS=0 PD=0 PS=0'))).ac!.current('Vb')[0]);
    const changed = imaginary((await simulate(deck('N', `${key} ${key.startsWith('A') ? '3p' : '5u'}`))).ac!.current('Vb')[0]);
    expect(Math.abs(changed - baseline)).toBeGreaterThan(1e-9);
  });

  it.each(['AD', 'AS', 'PD', 'PS', 'NRD', 'NRS'])('rejects missing and invalid %s values with element and line', key => {
    for (const suffix of [key, `${key} bogus`, `${key} W=10u`]) {
      expect(() => parse(deck('N', suffix))).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 5, context: expect.stringContaining('M1'), message: expect.stringContaining('M1') }));
    }
  });
});
