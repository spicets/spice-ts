import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT circuits. ngspice-47, numdgt=15, repeated twice.
const deck = (kind: 'vv' | 'vi', source1 = '0.01 20', source2 = '0.007 -35', diode = true, reverse = false) => {
  const sources = [
    `V1 a 0 DC 1.4 AC 0.01 20 DISTOF1 ${source1}`,
    kind === 'vv' ? `V2 b 0 DC 0 AC 0.007 -35 DISTOF1 ${source2}` : `I2 out 0 DC 0 AC 0.000007 -35 DISTOF1 ${source2}`,
  ];
  return `Two source diode
${reverse ? sources.reverse().join('\n') : sources.join('\n')}
R1 a out 1k
${kind === 'vv' ? 'R2 b out 1k' : 'R2 out 0 1k'}
${diode ? 'D1 out 0 dm' : ''}
C1 out 0 10n
L1 out z 10m
R3 z 0 2k
.model dm D(IS=1e-14 CJO=5p TT=1n)
`;
};

const acReference = {
  vv: [[4.684158755611947e-3, -1.90997169116770e-4], [4.681454769873104e-3, -2.52589565392288e-4], [4.614624864742331e-3, -8.90668621662361e-4]],
  vi: [[1.137353249738979e-3, 2.300230626118784e-3], [1.167556349509142e-3, 2.285179172913207e-3], [1.471817964835969e-3, 2.109836615494709e-3]],
};
const reference = [
  [[-4.78423689814366e-5, 4.048696180388736e-6], [-4.75760174595561e-5, 6.561343157312516e-6], [-3.64902208125138e-5, 3.097137990072873e-5]],
  [[-4.78423689814366e-8, 4.048696180388737e-9], [-4.75760174595561e-8, 6.561343157312516e-9], [-3.64902208125138e-8, 3.097137990072873e-8]],
  [[-4.63571152133312e-7, 5.612736721998641e-8], [-4.63459470471077e-7, 6.729488024684318e-8], [-4.98349330723224e-7, 2.988025926804186e-7]],
  [[-4.63571152133312e-10, 5.612736721998641e-11], [-4.63459470471077e-10, 6.729488024684319e-11], [-4.98349330723224e-10, 2.988025926804186e-10]],
];

describe('multiple distortion sources', () => {
  it.each(['vv', 'vi'] as const)('matches ngspice OP and AC baseline for %s', async kind => {
    const result = await simulate(`${deck(kind, '0.01 20', kind === 'vv' ? '0.007 -35' : '0.000007 -35')}.op\n.ac dec 1 100 10000\n.end`);
    expect(Math.abs(result.dc!.voltage('out') - 0.5524471928763033)).toBeLessThan(1e-4 * 0.5524471928763033);
    result.ac!.voltage('out').forEach((value, i) => {
      const phase = value.phase * Math.PI / 180;
      const [real, imaginary] = acReference[kind][i];
      expect(Math.hypot(value.magnitude * Math.cos(phase) - real, value.magnitude * Math.sin(phase) - imaginary)).toBeLessThan(1e-4 * Math.hypot(real, imaginary));
    });
  });

  it.each(['vv', 'vi'] as const)('matches complex native diode products with %s excitations', async kind => {
    const netlist = deck(kind, '0.01 20', kind === 'vv' ? '0.007 -35' : '0.000007 -35');
    const result = await simulate(`${netlist}.disto dec 1 100 10000\n.end`);
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    const vectors = [result.distortion!.voltage('out', 2), result.distortion!.current('V1', 2), result.distortion!.voltage('out', 3), result.distortion!.current('V1', 3)];
    const errors: number[] = [];
    vectors.forEach((vector, j) => vector.forEach((value, i) => {
      const [real, imaginary] = reference[j][i];
      const error = Math.hypot(value.real - real, value.imaginary - imaginary);
      const relative = error / Math.hypot(real, imaginary);
      errors.push(relative);
      expect(relative).toBeLessThanOrEqual(1e-4);
    }));
    console.log(`${kind} relative max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length)}`);
    const reversed = await simulate(`${deck(kind, '0.01 20', kind === 'vv' ? '0.007 -35' : '0.000007 -35', true, true)}.disto dec 1 100 10000\n.end`);
    for (const product of [2, 3] as const) {
      expect(reversed.distortion!.voltage('out', product)).toEqual(result.distortion!.voltage('out', product));
    }
  });

  it('cancels opposite and reinforces equal voltage source phasors', async () => {
    const run = async (second: string) => (await simulate(`${deck('vv', '0.01 0', second)}.disto dec 1 100 10000\n.end`)).distortion!;
    const [cancelled, single, reinforced] = await Promise.all([run('0.01 180'), run('0 0'), run('0.01 0')]);
    const cancellationReference = {
      2: [[3.140300088341686e-37, -1.83411780341122e-39], [3.135834268585928e-37, -1.83543304069654e-38], [2.538331418629211e-37, -1.83209506179750e-37]],
      3: [[6.455284879215011e-58, 2.470014736305395e-55], [6.518674018132320e-57, 2.476375134522715e-55], [1.259572566728300e-55, 2.803664164320379e-55]],
    };
    for (const product of [2, 3] as const) {
      cancelled.voltage('out', product).forEach((value, i) => {
        const [real, imaginary] = cancellationReference[product][i];
        expect(Math.hypot(value.real - real, value.imaginary - imaginary)).toBeLessThanOrEqual(1e-12);
      });
      reinforced.voltage('out', product).forEach((value, i) => {
        const factor = product === 2 ? 4 : 8;
        expect(Math.hypot(value.real - factor * single.voltage('out', product)[i].real, value.imaginary - factor * single.voltage('out', product)[i].imaginary)).toBeLessThanOrEqual(1e-12);
      });
    }
  });

  it('returns zero distortion in a linear multi-source circuit', async () => {
    const result = await simulate(`${deck('vv', '0.01 20', '0.007 -35', false)}.disto dec 1 100 10000\n.end`);
    for (const product of [2, 3] as const) for (const value of result.distortion!.voltage('out', product)) expect(value).toEqual({ real: 0, imaginary: 0 });
  });

  it('validates every active source', async () => {
    await expect(simulate(`${deck('vv', '0.01 20', '-0.007 -35')}.disto dec 1 100 10000\n.end`)).rejects.toThrow("Invalid DISTOF1 excitation on source 'V2'");
  });

  it('preserves the orientation of a current source', async () => {
    const normal = `${deck('vi', '0.01 20', '0.000007 -35')}.disto dec 1 100 10000\n.end`;
    const reversed = normal.replace('I2 out 0 DC 0 AC 0.000007 -35 DISTOF1 0.000007 -35', 'I2 0 out DC 0 AC 0.000007 145 DISTOF1 0.000007 145');
    const [a, b] = await Promise.all([simulate(normal), simulate(reversed)]);
    for (const product of [2, 3] as const) {
      a.distortion!.voltage('out', product).forEach((value, i) => {
        const other = b.distortion!.voltage('out', product)[i];
        expect(Math.hypot(value.real - other.real, value.imaginary - other.imaginary)).toBeLessThanOrEqual(1e-12);
      });
    }
  });

  it('accepts multiple F1 sources in two-tone analysis', async () => {
    const netlist = deck('vv').replace('DISTOF1 0.01 20', 'DISTOF1 0.01 20 DISTOF2 0.001 0');
    const result = await simulate(`${netlist}.disto dec 1 100 10000 0.9\n.end`);
    expect(result.distortion!.voltage('out', 'f1+f2')).toHaveLength(3);
  });
});
