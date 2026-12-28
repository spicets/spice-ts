import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Independently authored MIT-licensed circuits. ngspice-47: numdgt=15,
// disto dec 1 100 10000; print v(s) and i(v1) from disto1 and disto2.
const deck = (reverse = false, coupling = 'K1 L1 L2 0.7', diode = 'D1 s 0 dm') => `Transformer diode distortion
V1 in 0 DC 0.65 DISTOF1 0.01
R1 in p 1k
L1 p 0 10m
L2 ${reverse ? 'x s' : 's x'} 20m
${coupling}
R2 s 0 2k
Vbias b 0 0.8
Rb b s 1k
C2 x 0 10u
${diode}
.model dm D(IS=1e-14 CJO=5p TT=1n)
.disto dec 1 100 10000
.end`;

const reference = [
  [[3.079499309187498e-10, -4.50258539177447e-10], [1.825403423096831e-7, 1.249879120961819e-7], [-5.7457200100199e-6, -2.768926846944e-6]],
  [[-6.87618793080812e-14, 1.039390770216832e-13], [9.689974985657826e-11, 5.787370079672299e-11], [-2.63970612797499e-9, 3.202500309692387e-10]],
  [[3.953946489789254e-14, 4.472364049650954e-14], [2.043813491280239e-11, 1.090855011221857e-9], [-5.22303403774261e-8, -1.6842468647102e-8]],
  [[-5.02287917188679e-17, -5.22729732373386e-17], [6.163204505868677e-14, 5.418088536795127e-13], [-1.76051635992751e-11, 8.584266746309888e-12]],
] as const;

describe('distortion with coupled inductors', () => {
  it.each([false, true])('matches ngspice with reversed secondary=%s', async reverse => {
    const result = await simulate(deck(reverse));
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    const vectors = [result.distortion!.voltage('s', 2), result.distortion!.current('V1', 2),
      result.distortion!.voltage('s', 3), result.distortion!.current('V1', 3)];
    const errors: number[] = [];
    vectors.forEach((vector, j) => vector.forEach((actual, i) => {
      const sign = reverse && (j === 1 || j === 2) ? -1 : 1;
      const [real, imaginary] = reference[j][i].map(value => value * sign);
      const error = Math.hypot(actual.real - real, actual.imaginary - imaginary);
      const relative = error / Math.hypot(real, imaginary);
      errors.push(relative);
      expect(error).toBeLessThanOrEqual(1e-4 * Math.hypot(real, imaginary) + 1e-12);
    }));
    console.log(`reverse=${reverse} relative max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)}`);
  });

  it('returns zero harmonics for a linear coupled circuit', async () => {
    const result = await simulate(deck(false, 'K1 L1 L2 0.7', ''));
    for (const product of [2, 3] as const) {
      for (const value of [...result.distortion!.voltage('s', product), ...result.distortion!.current('V1', product)]) {
        expect(value).toEqual({ real: 0, imaginary: 0 });
      }
    }
  });

  it('agrees with an uncoupled circuit at zero coupling', async () => {
    const coupled = await simulate(deck(false, 'K1 L1 L2 0'));
    const uncoupled = await simulate(deck(false, ''));
    for (const product of [2, 3] as const) {
      expect(coupled.distortion!.voltage('s', product)).toEqual(uncoupled.distortion!.voltage('s', product));
      expect(coupled.distortion!.current('V1', product)).toEqual(uncoupled.distortion!.current('V1', product));
    }
  });

  it('retains structured rejection of indefinite coupling groups', async () => {
    const invalid = deck().replace('K1 L1 L2 0.7', 'L3 z 0 10m\nR3 z 0 1k\nK1 L1 L2 1\nK2 L2 L3 1\nK3 L1 L3 0');
    await expect(simulate(invalid)).rejects.toMatchObject({ name: 'InvalidCircuitError', message: expect.stringMatching(/not positive definite/i) });
  });
});
