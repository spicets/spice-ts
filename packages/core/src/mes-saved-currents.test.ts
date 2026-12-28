import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT deck, ngspice-47 (Homebrew), repeated three times.
const reference = [
  [8.02756189066745028e-3, -3.6517237917079084e-12, -8.0275618870157273e-3],
  [1.18371748423474754e-2, -4.0088406818852249e-12, -1.1837174838338635e-2],
  [1.54364117464182628e-2, -4.4290700958647293e-12, -1.5436411741989193e-2],
];
const keys = ['cd', 'cg', 'is'];
const circuit = (vd: number, analysis: string) => `MES saved currents MIT
VD supply 0 ${vd}
RD supply d 100
VG g 0 -0.5
VS s 0 0
Z1 d g s MOD 2 M=3
.model MOD NMF (LEVEL=1 BETA=0.005 VTO=-2 RD=0 RS=0)
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @z1[cd] @z1[cg] @z1[is] i(VD) i(VG) i(VS)
${analysis}
.end`;

function check(actual: number[], expected: number[], branches: number[]) {
  for (let i = 0; i < 3; i++) {
    expect(Number.isFinite(actual[i])).toBe(true);
    expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(1e-12 + 0.01 * Math.abs(expected[i]));
    expect(Math.abs(actual[i] + branches[i])).toBeLessThanOrEqual(1e-12 + 0.01 * Math.abs(branches[i]));
  }
  expect(Math.abs(actual[0] + actual[1] + actual[2])).toBeLessThanOrEqual(1e-12);
}

describe('MES saved terminal currents', () => {
  it.each([1, 1.5, 2])('reads OP at VD=%s', async vd => {
    const result = await simulate(circuit(vd, '.op'));
    const op = result.dc!;
    check(keys.map(k => op.deviceVectors.get(`@z1[${k}]`)![0]), reference[(vd - 1) * 2],
      ['VD', 'VG', 'VS'].map(k => op.currents.get(k)!));
  });

  it('reads all three DC sweep points', async () => {
    const result = await simulate(circuit(2, '.dc VD 1 2 0.5'));
    const dc = result.dcSweep!;
    for (let i = 0; i < 3; i++) check(keys.map(k => dc.deviceVectors.get(`@z1[${k}]`)![i]), reference[i],
      ['VD', 'VG', 'VS'].map(k => dc.currents.get(k)![i]));
  });

  it('retains the first sweep and resolves case-insensitive OP selectors', async () => {
    const deck = circuit(2, `.control
save all @Z1[CD] @z1[CG] @z1[is]
dc VD 1 2 0.5
let old = @z1[cd]
dc VD 2 3 0.5
setplot dc1
let residual = vecmax(abs(old - @Z1[CD]))
echo residual $&residual
op
let a = @Z1[CD]
let b = @z1[cg]
let c = @Z1[IS]
echo currents $&a $&b $&c
.endc`);
    const result = await simulate(deck);
    expect(result.control!.output[0]).toBe('residual 0');
    const values = result.control!.output[1].split(' ').slice(1).map(Number);
    expect(values).toHaveLength(3);
    expect(values.every(Number.isFinite)).toBe(true);
    expect(Math.abs(values[0] + values[1] + values[2])).toBeLessThan(1e-8);
  });

  it('does not share state across invocations', async () => {
    const first = await simulate(circuit(1, '.op'));
    await simulate(circuit(2, '.op'));
    const again = await simulate(circuit(1, '.op'));
    for (const k of keys) expect(again.dc!.deviceVectors.get(`@z1[${k}]`)).toEqual(first.dc!.deviceVectors.get(`@z1[${k}]`));
  });

  it('reads independently scaled instances sharing a model', async () => {
    const result = await simulate(`MES two instances MIT
VD supply 0 2
R1 supply t1 100
R2 supply t2 100
VD1 t1 d1 0
VD2 t2 d2 0
VG1 g1 0 -0.5
VG2 g2 0 -0.5
VS1 s1 0 0
VS2 s2 0 0
Z1 d1 g1 s1 MOD 1 M=1
Z2 d2 g2 s2 MOD 2 M=3
.model MOD NMF (LEVEL=1 BETA=0.005 VTO=-2 RD=0 RS=0)
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.save @z1[cd] @z1[cg] @z1[is] @z2[cd] @z2[cg] @z2[is] i(VD1) i(VD2) i(VG1) i(VG2) i(VS1) i(VS2)
.dc VD 1 2 0.5
.control
set numdgt=17
run
print @z1[cd] @z1[cg] @z1[is] @z2[cd] @z2[cg] @z2[is] i(VD1) i(VD2) i(VG1) i(VG2) i(VS1) i(VS2)
.endc
.end`);
    const dc = result.control!.runs[0].result.dcSweep!;
    const unscaled = [
      [5.26912604503416808e-3, -1.4930852822400505e-12, -5.2691260435410829e-3],
      [6.97764521869607707e-3, -1.8222335119854933e-12, -6.9776452168738437e-3],
      [7.71272941140054968e-3, -2.2487251530202548e-12, -7.7127294091518242e-3],
    ];
    for (const [index, expected] of [unscaled, reference].entries()) {
      const instance = index + 1;
      for (let i = 0; i < 3; i++) {
        const branches = [-dc.currents.get(`VD${instance}`)![i], dc.currents.get(`VG${instance}`)![i], dc.currents.get(`VS${instance}`)![i]];
        check(keys.map(k => dc.deviceVectors.get(`@z${instance}[${k}]`)![i]), expected[i], branches);
      }
    }
  });

  it('does not admit transient saved currents', async () => {
    await expect(simulate(circuit(1, '.tran 1n 2n'))).rejects.toThrow(/Unsupported saved device vector/i);
    await expect(simulate(circuit(1, `.control
tran 1n 2n
let a = @z1[cd]
.endc`))).rejects.toThrow(/Unsupported saved device vector/i);
  });

  it('does not admit a level-2 MES selector', async () => {
    const deck = circuit(1, `.control
op
let a = @z1[cd]
.endc`).replace('LEVEL=1', 'LEVEL=2').replace('MOD 2 M=3', 'MOD');
    await expect(simulate(deck)).rejects.toThrow(/not produced/i);
  });
});
