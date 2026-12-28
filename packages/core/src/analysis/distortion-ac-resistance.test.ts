import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Independently authored MIT-licensed circuits. References: ngspice-47 batch,
// numdgt=15, op and disto followed by print v(out) in each resulting plot.
const deck = (resistor = '', tone = '') => `independent resistor diode distortion
V1 in 0 DC 0.65 DISTOF1 0.01 ${tone}
R1 in out 1.5k ac=3k ${resistor}
D1 out 0 dm
C1 out 0 8n
.model dm D(IS=1e-14 CJO=5p TT=1n)
.op
.disto dec 1 100 10000 ${tone ? '0.7' : ''}
.end`;

function check(actual: { real: number; imaginary: number }, [real, imaginary]: readonly number[]) {
  expect(Math.hypot(actual.real - real, actual.imaginary - imaginary))
    .toBeLessThanOrEqual(1e-4 * Math.hypot(real, imaginary) + 1e-10);
}

describe('distortion with resistor AC resistance', () => {
  it.each([
    { resistor: '', op: 0.5769515875232215,
      hd2: [[-1.85768296807707e-5, 1.687179691467169e-7], [-1.84728069070548e-5, 1.681594898685276e-6], [-1.03383395933368e-5, 1.232337238890081e-5]],
      hd3: [[2.787960331697867e-7, -5.88193834765609e-9], [2.716915577174110e-7, -5.81335135595523e-8], [-8.05054239737619e-8, -1.86111669729783e-7]] },
    { resistor: 'm=2 scale=3', op: 0.5691036723409546,
      hd2: [[-1.58294235414453e-5, 1.976094041157852e-7], [-1.56623594693003e-5, 1.963762800827376e-6], [-4.85353340096858e-6, 1.123366832650200e-5]],
      hd3: [[2.229589549177760e-7, -6.44501572222938e-9], [2.123521219046538e-7, -6.30420016052592e-8], [-1.10132823268534e-7, -6.73692083866111e-8]] },
  ])('matches ngspice OP and harmonics with $resistor', async ({ resistor, op, hd2, hd3 }) => {
    const result = await simulate(deck(resistor));
    expect(Math.abs(result.dc!.voltage('out') - op)).toBeLessThanOrEqual(1e-4 * Math.abs(op) + 1e-10);
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    for (const [product, expected] of [[2, hd2], [3, hd3]] as const) {
      result.distortion!.voltage('out', product).forEach((actual, i) => check(actual, expected[i]));
    }
    const nominal = await simulate(deck(resistor).replace(' ac=3k', ''));
    expect(result.dc!.voltage('out')).toBe(nominal.dc!.voltage('out'));
  });

  it('matches ngspice two-tone products', async () => {
    const result = await simulate(deck('', 'DISTOF2 0.004 20'));
    const vectors = [
      ['f1+f2', [[-1.40046656920304e-5, -4.97518911795168e-6], [-1.41885027891139e-5, -4.39657542736847e-6], [-1.40572278701704e-5, 1.418361618744116e-6]]],
      ['f1-f2', [[-1.39590051858223e-5, 5.102208482555527e-6], [-1.37323614776838e-5, 5.665472536377965e-6], [-9.92615173921933e-6, 1.006792892202176e-5]]],
      ['2f1-f2', [[3.133958839171845e-7, -1.17321945768941e-7], [2.955193334318002e-7, -1.55627189061700e-7], [-3.49944755349874e-8, -2.76340978538047e-7]]],
    ] as const;
    for (const [product, expected] of vectors) {
      result.distortion!.voltage('out', product).forEach((actual, i) => check(actual, expected[i]));
    }
  });

  it('returns zero distortion in a linear RLC circuit', async () => {
    const result = await simulate(`independent linear distortion
V1 in 0 DC 1 DISTOF1 0.01
R1 in out 1.5k ac=3k m=2 scale=3
C1 out 0 8n
L1 out 0 1m
.disto dec 1 100 10000
.end`);
    for (const product of [2, 3] as const) {
      for (const actual of result.distortion!.voltage('out', product)) check(actual, [0, 0]);
    }
  });
});
