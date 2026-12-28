import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47 (https://ngspice.sourceforge.io/),
// ngspice -b with .control: set numdgt=16; op; print v(out) v(ref) i(h1);
// ac dec 1 100 10k; print v(out) i(h1); run; setplot disto2;
// print v(out) i(h1); setplot disto3; print v(out) i(h1); quit.
const deck = (gain: number) => `CCVS loaded diode distortion
V1 in 0 DC 0.6 AC 0.01 DISTOF1 0.01
D1 in ctrl DM
R1 sense 0 100
C1 ctrl 0 1n
H1 out ref VS ${gain}
VS ctrl sense 0
VREF ref 0 0.2
R2 out 0 1k
C2 out 0 10n
.model DM D IS=1e-14 TT=1n CJO=5p
.op
.ac dec 1 100 10k
.disto dec 1 100 10k
.end`;

// Positive transresistance, ngspice complex voltage and branch-current vectors.
const references = [
  [[4.9622788911927451e-3, -2.266027564608162e-7], [4.9622778196957793e-3, -2.266027052830170e-6], [4.9621706724433182e-3, -2.265975876198219e-5]],
  [[-4.962280314979855e-6, -3.095231506280885e-8], [-4.962420198374620e-6, -3.095230838157267e-7], [-4.976408218775070e-6, -3.095164027319349e-6]],
  [[2.7115283362059224e-4, -1.737048366755928e-8], [2.7115270081994150e-4, -1.737047220184701e-7], [2.7113942180518881e-4, -1.736932572946079e-6]],
  [[-2.711530519045278e-7, -3.390036516742473e-9], [-2.711745291990850e-7, -3.390034859385991e-8], [-2.733221156495681e-7, -3.389869136837602e-7]],
  [[3.3586405314879389e-6, 5.9702615452034566e-10], [3.3586538755921927e-6, 5.9702393501646280e-9], [3.3599879432579626e-6, 5.9680203602576907e-8]],
  [[-3.358629277810053e-9, -6.390590867314890e-11], [-3.357528511987234e-9, -6.390615798408439e-10], [-3.247493409736404e-9, -6.393108266816275e-9]],
];

describe('linear CCVS diode distortion', () => {
  it.each([200, -200])('matches ngspice for transresistance %s', async gain => {
    const result = await simulate(deck(gain));
    const repeat = await simulate(deck(gain));
    const sign = Math.sign(gain);
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    expect(result.ac!.frequencies).toHaveLength(3);
    result.ac!.frequencies.forEach((frequency, i) => expect(frequency).toBeCloseTo([100, 1000, 10000][i], 7));
    const op = [result.dc!.voltage('out'), result.dc!.voltage('ref'), result.dc!.current('H1')];
    const expectedOp = [0.2 + sign * 0.0170702637675212, 0.2, gain > 0 ? -2.170702637675212e-4 : -1.829297362324788e-4];
    op.forEach((value, i) => expect(Math.abs(value - expectedOp[i])).toBeLessThanOrEqual(1e-4 * Math.abs(expectedOp[i]) + 1e-10));
    const errors: number[] = [];
    for (let signal = 0; signal < 2; signal++) {
      const ac = signal === 0 ? result.ac!.voltage('out') : result.ac!.current('H1');
      expect(ac).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        const angle = ac[i].phase * Math.PI / 180;
        const real = ac[i].magnitude * Math.cos(angle);
        const imaginary = ac[i].magnitude * Math.sin(angle);
        expect(Math.hypot(real - sign * references[signal][i][0], imaginary - sign * references[signal][i][1]))
          .toBeLessThanOrEqual(1e-4 * Math.hypot(...references[signal][i] as [number, number]) + 1e-10);
      }
      for (const product of [2, 3] as const) {
        const values = signal === 0 ? result.distortion!.voltage('out', product) : result.distortion!.current('H1', product);
        const repeated = signal === 0 ? repeat.distortion!.voltage('out', product) : repeat.distortion!.current('H1', product);
        expect(values).toHaveLength(3);
        expect(values).toEqual(repeated);
        values.forEach((value, i) => {
          const [real, imaginary] = references[(product - 1) * 2 + signal][i].map(x => sign * x);
          const error = Math.hypot(value.real - real, value.imaginary - imaginary);
          const magnitude = Math.hypot(real, imaginary);
          errors.push(error / magnitude);
          expect(error).toBeLessThanOrEqual(1e-4 * magnitude + 1e-10);
        });
      }
    }
    console.log(`gain=${gain} max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length)} losses=0`);
  });

  it('returns exact zero distortion for a linear CCVS RLC circuit', async () => {
    const result = await simulate(`Linear RLC CCVS
V1 in 0 DISTOF1 0.01
R1 in ctrl 1k
L1 ctrl sense 1m
H1 out ref VS 200
VS sense 0 0
VREF ref 0 0.2
R2 out 0 1k
C1 out 0 10n
.disto dec 1 100 10k
.end`);
    for (const product of [2, 3] as const) {
      for (const values of [result.distortion!.voltage('out', product), result.distortion!.current('H1', product)]) {
        expect(values).toEqual(Array.from({ length: 3 }, () => ({ real: 0, imaginary: 0 })));
      }
    }
  });
});
