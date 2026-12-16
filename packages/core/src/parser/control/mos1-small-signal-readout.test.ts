import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored circuit, MIT. Native MOS1 ask returns the stored load derivatives.
const circuit = `MOS1 small-signal readout
vd d 0 1
vg g 0 3
m1 d g 0 0 nm
.model nm nmos(level=1 vto=1 kp=2)
`;

describe('MOS1 saved small-signal readouts', () => {
  it('exposes stored derivatives at the public control OP', async () => {
    const result = await simulate(`${circuit}.control
op
let gm = @m1[gm]
let gds = @m1[gds]
let gmbs = @m1[gmbs]
echo values $&gm $&gds $&gmbs
.endc
.end`);
    expect(result.control!.output).toEqual(['values 2 2 0']);
  });

  // ngspice-47, identical self-authored decks, numdgt=17. All eight sweeps
  // have the same normalized derivatives; m=2 doubles the native load fields.
  const reference = [
    [0, 0, 0], [0, 0, 0],
    [2.02380543547782084e-4, 5.79101014327868630e-7, 3.69494629670922767e-5],
    [7.17380543547781972e-4, 7.27639048347032585e-6, 1.30975168672145775e-4],
    [1.02999999999999988e-3, 2.23275122486066990e-4, 1.88051411410106997e-4],
    [1.02999999999999988e-3, 7.53275122486066944e-4, 1.88051411410106997e-4],
    [1.02999999999999988e-3, 1.28327512248606682e-3, 1.88051411410106997e-4],
  ];
  for (const polarity of [1, -1]) for (const inverse of [false, true]) for (const m of [1, 2]) {
    it(`matches ngspice for polarity ${polarity}, reverse ${inverse}, m=${m}`, async () => {
      const result = await simulate(`MOS1 small-signal oracle
vd d 0 ${polarity}
vg g 0 0
vb b 0 ${-polarity * 0.5}
m1 ${inverse ? '0 g d b' : 'd g 0 b'} nm m=${m} w=10u l=1u
.model nm ${polarity === 1 ? 'nmos' : 'pmos'}(level=1 vto=${polarity * 0.7} kp=100u gamma=0.4 phi=0.7 lambda=0.03)
.control
save all @m1[id] @m1[gm] @m1[gds] @m1[gmbs]
dc vg 0 ${polarity * 3} ${polarity * 0.5}
.endc
.end`);
      const sweep = result.dcSweep!;
      for (const [j, key] of ['gm', 'gds', 'gmbs'].entries()) {
        const values = sweep.deviceVectors.get(`@m1[${key}]`)!;
        expect(values).toHaveLength(reference.length);
        for (const [i, value] of values.entries()) {
          expect(Number.isFinite(value)).toBe(true);
          expect(Math.abs(value - m * reference[i][j])).toBeLessThanOrEqual(1e-12 + 1e-3 * Math.abs(m * reference[i][j]));
        }
      }
      expect(sweep.deviceVectors.get('@m1[id]')).toHaveLength(reference.length);
    });
  }

  it('resolves hierarchical mixed-case saves and keeps prior sweep samples', async () => {
    const result = await simulate(`Hierarchical readout
.subckt cell d g
Mn1 d g 0 0 nm
.model nm nmos(level=1 vto=1 kp=2)
.ends
Xtop d g cell
vd d 0 1
vg g 0 3
.control
save all @M.XTOP.MN1[GM]
dc vd 1 2 .5
let old = @m.xtop.mn1[gm]
dc vd 2 3 .5
setplot dc1
let residual = vecmax(abs(old - @m.xtop.mn1[gm]))
echo residual $&residual
.endc
.end`);
    expect([...result.control!.runs[0].result.dcSweep!.deviceVectors.get('@m.xtop.mn1[gm]')!]).toEqual([2, 3, 4]);
    expect(result.control!.output).toEqual(['residual 0']);
  });

  it('reads the last analysis load state even when an older plot is selected', async () => {
    const result = await simulate(`${circuit}.control
dc vd 1 1.5 .5
dc vd 2 3 .5
setplot dc1
let latest = @m1[gds]
echo latest $&latest
.endc
.end`);
    expect(result.control!.output).toEqual(['latest 0']);
  });

  it('rejects unknown parameters and non-MOS1 model readout', async () => {
    for (const expression of ['@m1[unknown]', '@m2[gm]']) {
      await expect(simulate(`${circuit}m2 d g 0 0 power
.model power vdmos(vto=1 kp=2)
.control
op
let x = ${expression}
.endc
.end`)).rejects.toThrow(/not available/);
    }
  });
});
