import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parseTitleless as parse } from './index.js';

// Self-authored circuit, MIT licensed. ngspice-47, set numdgt=17; run; print v(out) i(v1).
const deck = (parameters: string) => `Native whitespace-separated lossless line parameters
V1 in 0 DC 0 AC 1
T1 in 0 out 0 ${parameters}
R1 out 0 50
.ac lin 3 1k 3k
.print ac vr(out) vi(out)
.end`;

const output = [
  [0.999980260856137115, -0.0062831439655589493],
  [0.999921044203816112, -0.012566039883352606],
  [0.999822352380808965, -0.018848439715408175],
];
const current = [
  [-0.019999999999999997, 0],
  [-0.02, -1.3877787807814457e-19],
  [-0.02, 0],
];

it.each([
  'Z0 50 TD 1u', 'Z0=50 TD=1u', 'td 1u zo 50',
  'TD=1u zO 50', 'NL .25 F 250k Z0 50',
  'Z0 50 IC=1,0 TD 1u',
])('matches ngspice complex voltage and source current for %s', async parameters => {
  const ac = (await simulate(deck(parameters))).ac!;
  for (const [actual, oracle] of [[ac.voltage('out'), output], [ac.current('V1'), current]] as const) {
    expect(actual).toHaveLength(3);
    actual.forEach(({ magnitude, phase }, index) => {
      const radians = phase * Math.PI / 180;
      const [real, imaginary] = oracle[index];
      const error = Math.hypot(magnitude * Math.cos(radians) - real, magnitude * Math.sin(radians) - imaginary);
      expect(error).toBeLessThanOrEqual(Math.hypot(real, imaginary) > 1e-12 ? 1e-5 * Math.hypot(real, imaginary) : 1e-12);
    });
  }
});

it.each(['Z0', 'Z0 TD 1u', 'Z0 50 TD', 'Z0 50 TD 1u TD 2u', 'Z0 50 TD 1u BOGUS 4', 'Z0 BOGUS TD 1u', 'Z0 50 TD 1u 42'])(
  'reports a contextual parse error for %s', parameters => {
    expect(() => parse(`V1 in 0 0\nT1 in 0 out 0 ${parameters}`)).toThrowError(
      expect.objectContaining({ name: 'ParseError', line: 2, context: expect.stringContaining('T1') }),
    );
  },
);

it('keeps native last-wins behavior for impedance aliases', () => {
  const line = parse('T1 in 0 out 0 Z0 50 TD 1u ZO 75').compile().devices[0];
  expect(line).toMatchObject({ impedance: 75, delay: 1e-6 });
});
