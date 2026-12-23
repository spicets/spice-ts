import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT circuit. Identical ngspice-47 deck, numdgt=15, run twice.
const deck = `Two-tone multi source diode RLC
V1 a 0 DC 1.4 AC 0.01 20 DISTOF1 0.01 20 DISTOF2 0.004 -15
V2 b 0 DC 0 AC 0.007 -35 DISTOF1 0.007 -35 DISTOF2 0.003 45
R1 a out 1k
R2 b out 1k
D1 out 0 dm
C1 out 0 10n
L1 out z 10m
R3 z 0 2k
.model dm D(IS=1e-14 CJO=5p TT=1n)
`;

const reference = {
  'f1+f2': [[-3.82243709253776e-5, -5.17888748192864e-6], [-3.83510907150572e-5, -4.17248486982195e-6], [-3.82395141814086e-5, 6.375856455652710e-6]],
  'f1-f2': [[-3.76514607670993e-5, 8.383672820771361e-6], [-3.74211678989519e-5, 9.371395734527346e-6], [-3.36672770084660e-5, 1.921885985659087e-5]],
  '2f1-f2': [[-5.43936049658201e-7, 1.441451373698536e-7], [-5.42286383684433e-7, 1.528714450013751e-7], [-5.62889676301828e-7, 3.019601107269147e-7]],
};
const partialReference = {
  f1: [
    [[-2.41826145359623e-5, 7.656859204817453e-6], [-2.39752900124682e-5, 8.290852938618646e-6], [-2.0946201839277e-5, 1.4531500825353e-5]],
    [[-2.47421032582121e-5, -5.59039611107685e-6], [-2.48825971642474e-5, -4.93841833291079e-6], [-2.54164417458708e-5, 1.971197590758051e-6]],
    [[-3.63907927081402e-7, -6.70690870897591e-8], [-3.65378029720828e-7, -6.14171249387869e-8], [-4.1950363244511e-7, 2.144327906831177e-8]],
  ],
  f2: [
    [[-2.20679580208203e-5, -1.27240470400994e-5], [-2.23970786714857e-5, -1.21406145254733e-5], [-2.49666791225151e-5, -5.66548558966528e-6]],
    [[-2.51093458884399e-5, -4.29123977681981e-6], [-2.52155864745573e-5, -3.62994719007876e-6], [-2.53837098220864e-5, 3.327624500252112e-6]],
    [[-2.13249661581906e-7, -1.21438737411723e-7], [-2.15404060372493e-7, -1.18220216790102e-7], [-2.67386894094816e-7, -7.81456584378698e-8]],
  ],
};
const currentReference = [
  [[-3.82243709253776e-8, -5.17888748192864e-9], [-3.83510907150572e-8, -4.17248486982195e-9], [-3.82395141814086e-8, 6.375856455652711e-9]],
  [[-3.76514607670993e-8, 8.383672820771361e-9], [-3.74211678989519e-8, 9.371395734527346e-9], [-3.36672770084660e-8, 1.921885985659087e-8]],
  [[-5.43936049658201e-10, 1.441451373698536e-10], [-5.42286383684433e-10, 1.528714450013751e-10], [-5.62889676301828e-10, 3.019601107269147e-10]],
];
const products = ['f1+f2', 'f1-f2', '2f1-f2'] as const;
const mixedDeck = deck.replace('V2 b 0 DC 0 AC 0.007 -35 DISTOF1 0.007 -35 DISTOF2 0.003 45', 'I2 out 0 DC 0 AC 0.000007 -35 DISTOF1 0.000007 -35 DISTOF2 0.000003 45').replace('R2 b out 1k', 'R2 out 0 1k');

describe('two-tone multiple distortion sources', () => {
  it('matches OP and the two fundamental AC baselines', async () => {
    const f1 = await simulate(`${deck}.op\n.ac dec 1 100 10000\n.end`);
    expect(Math.abs(f1.dc!.voltage('out') - 0.5524471928763033)).toBeLessThan(1e-4 * 0.5524471928763033);
    const refs = [[4.684158755611947e-3, -1.90997169116770e-4], [4.681454769873104e-3, -2.52589565392288e-4], [4.614624864742331e-3, -8.90668621662361e-4]];
    f1.ac!.voltage('out').forEach((value, i) => {
      const phase = value.phase * Math.PI / 180;
      expect(Math.hypot(value.magnitude * Math.cos(phase) - refs[i][0], value.magnitude * Math.sin(phase) - refs[i][1])).toBeLessThan(1e-4 * Math.hypot(...refs[i] as [number, number]));
    });
    const f2deck = deck.replace('AC 0.01 20', 'AC 0.004 -15').replace('AC 0.007 -35', 'AC 0.003 45');
    const f2 = await simulate(`${f2deck}.ac dec 1 90 90\n.end`);
    const value = f2.ac!.voltage('out')[0];
    const phase = value.phase * Math.PI / 180;
    expect(Math.hypot(value.magnitude * Math.cos(phase) - 1.853355282676469e-3, value.magnitude * Math.sin(phase) - 3.337946173779536e-4)).toBeLessThan(1e-4 * Math.hypot(1.853355282676469e-3, 3.337946173779536e-4));
  });

  it('matches mixed-source OP and AC baselines', async () => {
    const f1 = await simulate(`${mixedDeck}.op\n.ac dec 1 100 10000\n.end`);
    expect(Math.abs(f1.dc!.voltage('out') - 0.5524471928763033)).toBeLessThan(1e-4 * 0.5524471928763033);
    const refs = [[1.137353249738979e-3, 2.300230626118784e-3], [1.167556349509142e-3, 2.285179172913207e-3], [1.471817964835969e-3, 2.109836615494709e-3]];
    f1.ac!.voltage('out').forEach((value, i) => {
      const phase = value.phase * Math.PI / 180;
      expect(Math.hypot(value.magnitude * Math.cos(phase) - refs[i][0], value.magnitude * Math.sin(phase) - refs[i][1])).toBeLessThan(1e-4 * Math.hypot(refs[i][0], refs[i][1]));
    });
    const f2deck = mixedDeck.replace('AC 0.01 20', 'AC 0.004 -15').replace('AC 0.000007 -35', 'AC 0.000003 45');
    const f2 = await simulate(`${f2deck}.ac dec 1 90 90\n.end`);
    const value = f2.ac!.voltage('out')[0];
    const phase = value.phase * Math.PI / 180;
    expect(Math.hypot(value.magnitude * Math.cos(phase) - 5.381426437252657e-4, value.magnitude * Math.sin(phase) + 9.77964968843681e-4)).toBeLessThan(1e-4 * Math.hypot(5.381426437252657e-4, 9.77964968843681e-4));
  });

  it.each([['voltage', deck], ['mixed', mixedDeck]] as const)('matches ngspice complex products for %s sources on both tones', async (_kind, circuit) => {
    const result = await simulate(`${circuit}.disto dec 1 100 10000 0.9\n.end`);
    const errors: number[] = [];
    for (const [j, product] of products.entries()) {
      result.distortion!.voltage('out', product).forEach((value, i) => {
        const [real, imaginary] = reference[product][i];
        const error = Math.hypot(value.real - real, value.imaginary - imaginary) / Math.hypot(real, imaginary);
        errors.push(error);
      });
      result.distortion!.current('V1', product).forEach((value, i) => {
        const [real, imaginary] = currentReference[j][i];
        errors.push(Math.hypot(value.real - real, value.imaginary - imaginary) / Math.hypot(real, imaginary));
      });
    }
    console.log(`relative max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)} all=${errors.join(',')}`);
    expect(Math.max(...errors)).toBeLessThanOrEqual(1e-4);
  });

  it.each(['f1', 'f2'] as const)('matches ngspice when only %s has multiple sources', async tone => {
    const circuit = tone === 'f1' ? deck.replace(' DISTOF2 0.003 45', '') : deck.replace(' DISTOF1 0.007 -35', '');
    const result = await simulate(`${circuit}.disto dec 1 100 10000 0.9\n.end`);
    const errors: number[] = [];
    for (const [j, product] of products.entries()) result.distortion!.voltage('out', product).forEach((value, i) => {
      const [real, imaginary] = partialReference[tone][j][i];
      errors.push(Math.hypot(value.real - real, value.imaginary - imaginary) / Math.hypot(real, imaginary));
    });
    console.log(`${tone} relative max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)} all=${errors.join(',')}`);
    expect(Math.max(...errors)).toBeLessThanOrEqual(1e-4);
  });

  it('is invariant to source order and current orientation', async () => {
    const reversedOrder = deck.replace(/(V1 [^\n]+)\n(V2 [^\n]+)/, '$2\n$1');
    const reversedCurrent = mixedDeck.replace('I2 out 0 DC 0 AC 0.000007 -35 DISTOF1 0.000007 -35 DISTOF2 0.000003 45', 'I2 0 out DC 0 AC 0.000007 145 DISTOF1 0.000007 145 DISTOF2 0.000003 225');
    for (const [a, b] of [[deck, reversedOrder], [mixedDeck, reversedCurrent]]) {
      const [first, second] = await Promise.all([simulate(`${a}.disto dec 1 100 10000 0.9\n.end`), simulate(`${b}.disto dec 1 100 10000 0.9\n.end`)]);
      for (const product of products) first.distortion!.voltage('out', product).forEach((value, i) => {
        const other = second.distortion!.voltage('out', product)[i];
        expect(Math.hypot(value.real - other.real, value.imaginary - other.imaginary)).toBeLessThanOrEqual(1e-12);
      });
    }
  });

  it('cancels opposite tones and reinforces equal tones', async () => {
    const equal = deck.replace('DISTOF1 0.01 20 DISTOF2 0.004 -15', 'DISTOF1 0.01 0 DISTOF2 0.004 0').replace('DISTOF1 0.007 -35 DISTOF2 0.003 45', 'DISTOF1 0.01 0 DISTOF2 0.004 0');
    const cancelled = equal.replace('DISTOF1 0.01 0 DISTOF2 0.004 0\nR1', 'DISTOF1 0.01 180 DISTOF2 0.004 0\nR1');
    const single = equal.replace('DISTOF1 0.01 0 DISTOF2 0.004 0\nR1', 'DISTOF1 0 DISTOF2 0\nR1');
    const [a, b, c] = await Promise.all([equal, cancelled, single].map(s => simulate(`${s}.disto dec 1 100 10000 0.9\n.end`)));
    for (const product of products) a.distortion!.voltage('out', product).forEach((value, i) => {
      const zero = b.distortion!.voltage('out', product)[i];
      const one = c.distortion!.voltage('out', product)[i];
      const factor = product === '2f1-f2' ? 8 : 4;
      expect(Math.hypot(zero.real, zero.imaginary)).toBeLessThanOrEqual(1e-12);
      expect(Math.hypot(value.real - factor * one.real, value.imaginary - factor * one.imaginary)).toBeLessThanOrEqual(1e-12);
    });
  });

  it('returns zero for linear circuits', async () => {
    const result = await simulate(`${deck.replace('D1 out 0 dm\n', '')}.disto dec 1 100 10000 0.9\n.end`);
    for (const product of products) for (const value of result.distortion!.voltage('out', product)) expect(value).toEqual({ real: 0, imaginary: 0 });
  });

  it('validates every active F2 excitation', async () => {
    const invalid = deck.replace('DISTOF2 0.003 45', 'DISTOF2 -0.003 45');
    await expect(simulate(`${invalid}.disto dec 1 100 10000 0.9\n.end`)).rejects.toThrow("Invalid DISTOF2 excitation on source 'V2'");
  });
});
