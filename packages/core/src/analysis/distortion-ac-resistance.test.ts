import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Independently authored decks. Reference vectors from ngspice-47, batch mode,
// with `set numdgt=15`, `op`, `disto dec 1 100 10000`, and `print v(out)`
// in each distortion plot. The control commands do not alter the circuit.
const deck = (resistor: string, tones = '') => `authored distortion ac resistor
V1 in 0 DC 0.7 DISTOF1 0.01 ${tones}
R1 in out 1k ac=2k ${resistor}
D1 out 0 dm
C1 out 0 10n
.model dm D(IS=1e-14 CJO=5p TT=1n)
.op
.disto dec 1 100 10000 ${tones ? '0.7' : ''}
.end`;

const reference = [
  {
    resistor: '', op: 0.5964613562006797,
    hd2: [[-1.05931337389519e-5, 5.917882749015991e-8], [-1.05706519851187e-5, 5.910459137091810e-7], [-8.53201239697121e-6, 5.229898810863505e-6]],
    hd3: [[1.263274504746449e-7, -1.62308513196506e-9], [1.251211914223997e-7, -1.61594739636308e-8], [3.471276321965228e-8, -1.04941107283574e-7]],
  },
  {
    resistor: 'm=2 scale=3', op: 0.5880045809662213,
    hd2: [[-9.28528117285860e-6, 7.253879272493440e-8], [-9.24678383759889e-6, 7.236101779384265e-7], [-6.04952614721091e-6, 5.728163036148384e-6]],
    hd3: [[1.046246369213324e-7, -1.87664447097417e-9], [1.026816185921898e-7, -1.86056578473765e-8], [-1.11655138104856e-8, -8.08275680260191e-8]],
  },
];

function expectComplex(actual: { real: number; imaginary: number }, [real, imaginary]: number[]) {
  expect(Math.hypot(actual.real - real, actual.imaginary - imaginary))
    .toBeLessThanOrEqual(1e-4 * Math.hypot(real, imaginary) + 1e-10);
}

describe('distortion with resistor AC resistance', () => {
  it.each(reference)('matches ngspice OP and harmonics with resistor $resistor', async ({ resistor, op, hd2, hd3 }) => {
    const result = await simulate(deck(resistor));
    expect(Math.abs(result.dc!.voltage('out') - op)).toBeLessThanOrEqual(1e-4 * Math.abs(op) + 1e-10);
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    for (const [product, expected] of [[2, hd2], [3, hd3]] as const) {
      result.distortion!.voltage('out', product).forEach((value, i) => expectComplex(value, expected[i]));
    }
  });

  it('matches ngspice two-tone products', async () => {
    const result = await simulate(deck('', 'DISTOF2 0.004 20'));
    const expected = [
      ['f1+f2', [[-7.97724224186929e-6, -2.86065436056283e-6], [-8.04496999674140e-6, -2.65870039342715e-6], [-8.29122877767203e-6, -5.78019301372088e-7]]],
      ['f1-f2', [[-7.96115863146918e-6, 2.905182064967848e-6], [-7.88419584451838e-6, 3.103805396886608e-6], [-6.74367651213871e-6, 4.861937953956442e-6]]],
      ['2f1-f2', [[1.421727325785270e-7, -5.26448413511220e-8], [1.375960330403357e-7, -6.33886751851706e-8], [5.241756202759366e-8, -1.30697479312336e-7]]],
    ] as const;
    for (const [product, values] of expected) {
      result.distortion!.voltage('out', product).forEach((value, i) => expectComplex(value, [...values[i]]));
    }
  });

  it('returns zero distortion for a linear RLC circuit with an AC override', async () => {
    const result = await simulate(`authored linear distortion
V1 in 0 DC 1 DISTOF1 0.01
R1 in out 1k ac=2k m=2 scale=3
C1 out 0 10n
L1 out 0 1m
.disto dec 1 100 10000
.end`);
    for (const product of [2, 3] as const) {
      for (const value of result.distortion!.voltage('out', product)) expectComplex(value, [0, 0]);
    }
  });
});
