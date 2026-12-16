import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';
import type { SensitivityResult } from '../results.js';

function check(result: SensitivityResult, device: string, parameter: string, expected: readonly (readonly [number, number])[]) {
  const entry = result.entries.find(e => e.device === device && e.parameter === parameter);
  expect(entry).toBeDefined();
  expect(entry!.ac).toHaveLength(expected.length);
  expected.forEach(([real, imaginary], i) => {
    expect(Math.abs(entry!.ac![i].real - real)).toBeLessThanOrEqual(1e-5 * Math.abs(real) + 1e-10);
    expect(Math.abs(entry!.ac![i].imaginary - imaginary)).toBeLessThanOrEqual(1e-5 * Math.abs(imaginary) + 1e-10);
  });
}

// Independently authored deck, identical bytes to ngspice-47 -b -r input.
const deck = `Independent RC sensitivity
V1 in 0 DC 0 AC 1
R1 in out 1k ac=2k m=2 scale=3
C1 out 0 100n
.sens v(out) ac dec 1 100 10k
.end
`;

describe('.sens AC resistor override', () => {
  it('matches ngspice-47 nominal resistance, multiplier and scale vectors', async () => {
    const result = (await simulate(deck)).sensitivity!;
    expect(result.frequencies).toEqual([100, 1000, 10000]);
    const expected = {
      resistance: [[0, 0], [0, 0], [0, 0]],
      multiplier: [[0.03313419262651474, 0.08476835161367186], [0.1713941363792693, -0.1160714612123652], [0.002798701390786707, -0.0263029013265642]],
      scale: [[-0.02208943966124163, -0.0565121778960961], [-0.1142626433218366, 0.0773808967595291], [-0.001865799061364325, 0.01753525001553196]],
    } as const;
    for (const [parameter, values] of Object.entries(expected)) check(result, 'R1', parameter, values);
    check(result, 'C1', 'capacitance', [
      [-662683.8525315792, -1695367.032276717], [-3427882.728035644, 2321429.224552229], [-55974.02782501817, 526058.0266185375],
    ]);
    check(result, 'C1', 'multiplier', [
      [-0.06626838525012702, -0.1695367032199176], [-0.3427882727435237, 0.2321429224145622], [-0.005597402781328238, 0.05260580265082417],
    ]);
    check(result, 'C1', 'scale', [
      [-0.06626838525315792, -0.1695367032276717], [-0.3427882727444142, 0.2321429224151652], [-0.005597402781729125, 0.05260580265459179],
    ]);
    // V1 is evaluated after every resistor perturbation. Its transfer vector
    // verifies that nominal resistance, multiplier and scale were restored.
    check(result, 'V1', 'acMagnitude', [
      [0.965688530348578, -0.182027999555941], [0.2196326273899373, -0.4139977492181109], [0.002806578272263106, -0.05290275409119907],
    ]);
  });

  it('handles an override with default multiplier and scale', async () => {
    const result = (await simulate(deck.replace('ac=2k m=2 scale=3', 'ac=2k'))).sensitivity!;
    check(result, 'R1', 'resistance', [[0, 0], [0, 0], [0, 0]]);
    check(result, 'R1', 'multiplier', [
      [0.03060840425398429, 0.1198637881705671], [0.474789383760194, -0.1094062746222157], [0.01250625289146669, -0.07808149642372716],
    ]);
    check(result, 'R1', 'scale', [
      [-0.03060837364349623, -0.1198636682986181], [-0.4747889089384846, 0.1094061652084923], [-0.01250624038436232, 0.07808141833691463],
    ]);
  });

  it('uses the ordinary AC-resistance derivative when ac= is absent', async () => {
    const result = (await simulate(deck.replace('1k ac=2k m=2 scale=3', '1k'))).sensitivity!;
    // v(r1_ac), the native small-signal resistance vector. ngspice v(r1)
    // becomes zero after the first frequency, an independent native divergence.
    check(result, 'R1', 'resistance', [
      [-7.833701109083566e-6, -6.2092509732209e-5], [-4.058590877488325e-4, -1.954680072235313e-4], [-4.818837096153545e-5, 1.475535234821823e-4],
    ]);
  });

  it('retains the analytic derivative without an override with m and scale', async () => {
    const result = (await simulate(deck.replace('1k ac=2k m=2 scale=3', '1k m=2 scale=3'))).sensitivity!;
    const expected = result.frequencies.map(f => {
      const x = 2 * Math.PI * f * 100e-9 * 1500;
      return [-2 * x * x / (1000 * (1 + x * x) ** 2), -x * (1 - x * x) / (1000 * (1 + x * x) ** 2)] as const;
    });
    check(result, 'R1', 'resistance', expected);
  });

  it('accepts a negative override as ordinary AC does', async () => {
    const result = (await simulate(deck.replace('ac=2k', 'ac=-2k'))).sensitivity!;
    check(result, 'R1', 'multiplier', [
      [0.03313419262651474, -0.08476835161367186], [0.1713941363792693, 0.1160714612123652], [0.002798701390786707, 0.0263029013265642],
    ]);
  });

  it('retains a structured error for a zero override rather than returning NaNs', async () => {
    await expect(simulate(deck.replace('ac=2k', 'ac=0'))).rejects.toBeInstanceOf(InvalidCircuitError);
  });
});
