import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored MIT test decks, ngspice-47, control `set numdgt=15; op; print i(vd)`.
const cases = [
  { polarity: 'NMOS', vd: 1, vg: 2, l: 2, m: 3, params: 'w=20u l 2u m 3', reference: -2.40000000103000e-3 },
  { polarity: 'NMOS', vd: 0.2, vg: 1.5, l: 1, m: 1, params: 'OFF w 20u l 1u m 1', reference: -2.80000000210000e-4 },
  { polarity: 'NMOS', vd: 1, vg: 1.5, l: 1, m: 2, params: 'w=20u m 2 l 1u', reference: -1.28000000102000e-3 },
  { polarity: 'NMOS', vd: 0.4, vg: 2, l: 2, m: 1, params: 'OFF l 2u m 1 w 20u', reference: -4.40000000410000e-4 },
  { polarity: 'PMOS', vd: -1, vg: -2, l: 2, m: 3, params: 'w=20u l 2u m 3', reference: 2.400000001030000e-3 },
  { polarity: 'PMOS', vd: -0.2, vg: -1.5, l: 1, m: 1, params: 'OFF w 20u l 1u m 1', reference: 2.800000002099999e-4 },
  { polarity: 'PMOS', vd: -1, vg: -1.5, l: 1, m: 2, params: 'w=20u m 2 l 1u', reference: 1.280000001020000e-3 },
  { polarity: 'PMOS', vd: -0.4, vg: -2, l: 2, m: 1, params: 'OFF l 2u m 1 w 20u', reference: 4.400000004100000e-4 },
];

function deck(c: typeof cases[number], params: string): string {
  return `MOS mixed geometry
Vd d 0 ${c.vd}
Vg g 0 ${c.vg}
M1 d g 0 0 NM ${params}
.model NM ${c.polarity}(LEVEL=1 VTO=${c.polarity === 'NMOS' ? 0.7 : -0.7} KP=100u)
.control
set noaskquit
set numdgt=15
op
print i(vd)
quit
.endc
.end`;
}

describe('MOS mixed instance geometry (#2906)', () => {
  it.each(cases)('matches canonical form and ngspice: $polarity $params at $vd, $vg', async c => {
    const mixed = (await simulate(deck(c, c.params))).dc!.current('Vd');
    const canonical = (await simulate(deck(c, `w=20u l=${c.l}u m=${c.m}`))).dc!.current('Vd');
    expect(Math.abs(mixed - canonical)).toBeLessThanOrEqual(1e-12 + 1e-12 * Math.abs(canonical));
    expect(Math.abs(mixed - c.reference)).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(c.reference));
  });

  it('keeps model and node disambiguation and THERMAL', () => {
    for (const nodes of ['d g 0', 'd g 0 b', 'd g 0 b t']) {
      const text = `MOS\nM1 ${nodes} nm W=20u L 2u M 3 THERMAL\n.model nm NMOS(LEVEL=1)\n.end`;
      expect(parse(text).toNetlist()).toMatch(new RegExp(`M1 ${nodes} nm .*L=0.000002.*M=3`, 'i'));
    }
  });

  it('preserves embedded and scientific scale values', async () => {
    const mixed = (await simulate(deck(cases[0], 'w=20u l 2u5 m 1e0'))).dc!.current('Vd');
    const canonical = (await simulate(deck(cases[0], 'w=20u l=2u m=1'))).dc!.current('Vd');
    expect(mixed).toBe(canonical);
  });

  it('retains existing OP parsing of MOS IC vectors', async () => {
    const result = await simulate(deck(cases[0], 'w=20u l 2u m 3 IC=0,5'));
    expect(result.dc!.current('Vd')).toBeCloseTo(cases[0].reference, 12);
  });

  it('does not silently accept the unanchored all-bare form', () => {
    expect(() => parse(deck(cases[0], 'w 20u l 2u m 3'))).toThrow();
  });

  it.each(['w=20u l', 'w=20u l m=3', 'w=20u m nonsense', 'w=20u l 2u stray'])('rejects malformed %s with line and context', params => {
    const text = deck(cases[0], params);
    expect(() => parse(text)).toThrow(expect.objectContaining({ code: 'PARSE_ERROR', line: 4, context: `M1 d g 0 0 NM ${params}` }));
  });
});
