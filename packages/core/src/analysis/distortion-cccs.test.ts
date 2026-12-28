import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored circuit, MIT. Identical deck (plus .control) run using ngspice-47
// -b: set numdgt=16; op; run; setplot; setplot disto2; print frequency
// v(out); setplot disto3; print frequency v(out); quit. With .op in the
// deck these plots are HD2 and HD3, respectively. For two-tone, disto2,
// disto3, disto4 are f1+f2, f1-f2, 2f1-f2, respectively.
const deck = (gain: number, twoTone = false) => `CCCS loaded diode distortion
V1 in 0 DC 0.6 DISTOF1 0.01${twoTone ? ' DISTOF2 0.005' : ''}
D1 in ctrl DM
VS ctrl sense 0
R1 sense 0 100
C1 ctrl 0 1n
F1 out 0 VS ${gain}
R2 out 0 1k
C2 out 0 10n
.model DM D IS=1e-14 TT=1n CJO=5p
.op
.disto dec 1 100 10k${twoTone ? ' 0.7' : ''}
.end`;

// Complex volts, gain +2. Bound matches the existing distortion VCCS tests.
const single = [
  [[-2.711098033925168e-3, 3.4242367502839753e-5], [-2.669159054092022e-3, 3.3715346624411187e-4], [-1.042816875606115e-3, 1.3278116599069144e-3]],
  [[-3.357458860698896e-5, 6.2689582394489307e-7], [-3.244500276062875e-5, 6.0560365456078647e-6], [-7.626704500033454e-6, 1.3779197261017425e-5]],
];
const twoTone = [
  [[-2.711217433009640e-3, 2.9107287728881452e-5], [-2.699265219303757e-3, 1.8240114498318594e-4], [-1.932380770563122e-3, 1.2313957213763414e-3]],
  [[-2.711518669287359e-3, 5.1371480046871161e-6], [-2.702254175098710e-3, 1.5871023020037927e-4], [-1.947866890206627e-3, 1.2239381312742744e-3]],
  [[-5.037627728983946e-5, 4.0759986080250373e-7], [-4.965647356288587e-5, 5.9640030090704361e-6], [-1.991136191507728e-5, 2.4338961942745799e-5]],
];

describe('linear CCCS diode distortion', () => {
  it.each([2, -2])('matches ngspice HD2 and HD3 for gain %s', async (gain) => {
    const result = await simulate(deck(gain));
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    for (const product of [2, 3] as const) {
      result.distortion!.voltage('out', product).forEach((value, i) => {
        const [real, imaginary] = single[product - 2][i].map(x => x * Math.sign(gain));
        expect(Number.isFinite(value.real) && Number.isFinite(value.imaginary)).toBe(true);
        expect(Math.hypot(value.real - real, value.imaginary - imaginary))
          .toBeLessThanOrEqual(1e-4 * Math.hypot(real, imaginary) + 1e-10);
      });
    }
  });

  it.each([2, -2])('matches ngspice two-tone products for gain %s', async (gain) => {
    const result = await simulate(deck(gain, true));
    for (const [j, product] of (['f1+f2', 'f1-f2', '2f1-f2'] as const).entries()) {
      result.distortion!.voltage('out', product).forEach((value, i) => {
        const [real, imaginary] = twoTone[j][i].map(x => x * Math.sign(gain));
        expect(Number.isFinite(value.real) && Number.isFinite(value.imaginary)).toBe(true);
        expect(Math.hypot(value.real - real, value.imaginary - imaginary))
          .toBeLessThanOrEqual(1e-4 * Math.hypot(real, imaginary) + 1e-10);
      });
    }
  });

  it('binds a controlling source declared after F and ignores other voltage branches', async () => {
    const baseline = await simulate(deck(2));
    const reordered = deck(2).replace('VS ctrl sense 0\n', 'Vother unused 0 0\nRother unused 0 1k\n')
      .replace('F1 out 0 VS 2', 'F1 out 0 VS 2\nVS ctrl sense 0');
    const result = await simulate(reordered);
    for (const product of [2, 3] as const) {
      expect(result.distortion!.voltage('out', product)).toEqual(baseline.distortion!.voltage('out', product));
    }
  });

  it('produces zero output harmonics at zero gain', async () => {
    const result = await simulate(deck(0));
    for (const product of [2, 3] as const) {
      expect(result.distortion!.voltage('out', product)).toEqual(
        Array.from({ length: 3 }, () => ({ real: 0, imaginary: 0 })),
      );
    }
  });

  it('produces zero harmonics for an otherwise-linear circuit', async () => {
    const result = await simulate(deck(2).replace('D1 in ctrl DM', 'Rin in ctrl 1k'));
    for (const product of [2, 3] as const) {
      expect(result.distortion!.voltage('out', product)).toEqual(
        Array.from({ length: 3 }, () => ({ real: 0, imaginary: 0 })),
      );
    }
  });

  it('still rejects unsupported nonlinear devices', async () => {
    await expect(simulate(deck(2).replace('D1 in ctrl DM', 'Q1 in ctrl 0 QM\n.model QM NPN')))
      .rejects.toThrow('Q1 (BJT)');
  });
});
