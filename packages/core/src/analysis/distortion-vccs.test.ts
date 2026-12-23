import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Original self-authored circuit, MIT. ngspice-47: ngspice -b <deck> with
// .control: set numdgt=16; op; print v(ctrl) v(out); run; setplot disto1;
// print frequency v(out); setplot disto2; print frequency v(out); quit.
const deck = (gm: number) => `Self-authored MIT linear VCCS diode distortion
V1 in 0 DC 0.6 DISTOF1 0.01
D1 in ctrl DM
R1 ctrl 0 100
C1 ctrl 0 1n
G1 out 0 ctrl 0 ${gm}
R2 out 0 1k
C2 out 0 10n
.model DM D IS=1e-14 TT=1n CJO=5p
.disto dec 1 100 10k
.end`;

// Fixed complex bound selected before implementation: 1e-4 relative + 1e-10 V.
const references = [
  [
    { real: -2.711098033925169e-4, imaginary: 3.4242367502839757e-6 },
    { real: -2.669159054092023e-4, imaginary: 3.3715346624411199e-5 },
    { real: -1.042816875606115e-4, imaginary: 1.3278116599069141e-4 },
  ],
  [
    { real: -3.357458860698895e-6, imaginary: 6.2689582394489296e-8 },
    { real: -3.244500276062872e-6, imaginary: 6.056036545607862e-7 },
    { real: -7.626704500033459e-7, imaginary: 1.3779197261017432e-6 },
  ],
];

describe('linear VCCS diode distortion', () => {
  it.each([0.002, -0.002])('matches ngspice for gm=%s', async (gm) => {
    const result = await simulate(deck(gm).replace('.end', '.op\n.end'));
    const ctrlRef = 8.5351318837605956e-3;
    expect(Math.abs(result.dc!.voltage('ctrl') - ctrlRef))
      .toBeLessThanOrEqual(1e-4 * Math.abs(ctrlRef) + 1e-10);
    const dc = result.dc!.voltage('out');
    const dcRef = gm > 0 ? -1.707026376752119e-2 : 1.7070263767521191e-2;
    expect(Math.abs(dc - dcRef)).toBeLessThanOrEqual(1e-4 * Math.abs(dcRef) + 1e-10);
    expect(result.distortion?.frequencies).toEqual([100, 1000, 10000]);
    for (const product of [2, 3] as const) {
      const values = result.distortion!.voltage('out', product);
      values.forEach((value, i) => {
        const ref = references[product - 2][i];
        const sign = gm > 0 ? 1 : -1;
        const error = Math.hypot(value.real - sign * ref.real, value.imaginary - sign * ref.imaginary);
        expect(error).toBeLessThanOrEqual(1e-4 * Math.hypot(ref.real, ref.imaginary) + 1e-10);
      });
    }
  });

  it('has zero harmonics for an otherwise-linear RLC and VCCS circuit', async () => {
    const result = await simulate(`Linear RLC and VCCS
V1 in 0 DC 0 DISTOF1 0.01
R1 in ctrl 1k
L1 ctrl 0 1m
G1 out 0 ctrl 0 0.002
R2 out 0 1k
C1 out 0 10n
.disto dec 1 100 10k
.end`);
    for (const product of [2, 3] as const) {
      expect(result.distortion!.voltage('out', product)).toEqual(
        Array.from({ length: 3 }, () => ({ real: 0, imaginary: 0 })),
      );
    }
  });

  it.each([
    ['G1 out 0 POLY(1) in 0 0 0 1', 'found bG1 (BehavioralCurrentSource)'],
    ['G1 out 0 VALUE={V(in)*V(in)}', 'found bG1 (BehavioralCurrentSource)'],
    ['E1 out 0 in 0 2', 'found E1 (VCVS)'],
  ])('continues to reject unsupported controlled source %s', async (source, message) => {
    await expect(simulate(`Unsupported controlled source
V1 in 0 DC 0 DISTOF1 0.01
${source}
R1 out 0 1k
.disto dec 1 100 10k
.end`)).rejects.toThrow(message);
  });
});
