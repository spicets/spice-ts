import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, byte-identical to the ngspice-47 reference input.
// ngspice-47 a80f6e3e95d51534905b1f23410a951802666656:
// dionoise.c:101-107 calls N_GAIN for flicker; nevalsrc.c:43-68
// leaves its SP-mode injected current at zero, unlike ordinary .noise.
const deck = (bias: string, options: string, kf: string) => `diode sp noise
V1 in 0 dc ${bias} ac 1 portnum 1 z0 50
V2 out 0 dc 0 ac 0 portnum 2 z0 75
D1 in x dm
R1 x out 200
C1 x 0 1u
.model dm D(is=1e-12 kf=${kf} af=1)
${options}
.sp dec 1 1k 100k 1
.control
set numdgt=16
run
print cy_1_1 cy_1_2 cy_2_1 cy_2_2
.endc
.end
`;

// ngspice -b, values in Cy_1_1, Cy_1_2, Cy_2_1, Cy_2_2 order,
// three frequency points per vector. Both KF values printed identical results.
const cases = [
  ['forward', '.7', '', [
    [[6.702305083150837e-23, 2.9685012316370186e-40], [1.595011437049746e-22, 2.0348761037723623e-39], [1.766453068078439e-22, -3.043975913826165e-40]],
    [[-5.750029778381448e-23, 7.577966110793808e-24], [-9.082575610566704e-24, 1.196992934443042e-23], [-1.065976225329487e-25, 1.404850413267352e-24]],
    [[-5.750029778381448e-23, -7.577966110793808e-24], [-9.082575610566704e-24, -1.196992934443042e-23], [-1.065976225329487e-25, -1.404850413267352e-24]],
    [[6.196314082133388e-23, 5.763470663488057e-41], [7.957631371042552e-23, 9.84351444809817e-41], [8.28415530702249e-23, 2.8965169540735876e-41]],
  ]],
  ['reverse', '-.5', '', [
    [[4.805933588730602e-31, 1.4288873295487526e-57], [4.805933589452006e-31, -2.16467158124298e-58], [4.8059335894637875e-31, 4.29730473792406e-59]],
    [[-1.863388466758125e-31, -2.260748992746263e-31], [-3.024241764009943e-33, -3.669149854566603e-32], [-3.043200285805028e-35, -3.692151209258232e-33]],
    [[-1.863388466758125e-31, 2.2607489927462627e-31], [-3.024241764009943e-33, 3.669149854566603e-32], [-3.043200285805028e-35, 3.692151209258232e-33]],
    [[5.074541897713535e-23, -1.222965433663742e-39], [8.235878754360543e-23, -9.939256980417653e-41], [8.287508252971807e-23, -3.112178489340006e-41]],
  ]],
  ['hot', '.7', '.options temp=80', [
    [[8.372643307028976e-23, 1.6920812889770927e-40], [2.3476022324033125e-22, 5.215165754636601e-39], [2.796994657044423e-22, 7.221276172866844e-40]],
    [[-7.433360329809929e-23, 7.474593880998638e-24], [-1.721614823587112e-23, 1.7311647834714652e-23], [-2.211753951273711e-25, 2.224022759150674e-24]],
    [[-7.433360329809929e-23, -7.474593880998635e-24], [-1.721614823587112e-23, -1.7311647834714652e-23], [-2.211753951273711e-25, -2.224022759150674e-24]],
    [[7.760151263068136e-23, 9.412832817252747e-41], [9.29030637019459e-23, -2.305628530089149e-40], [9.745595291232964e-23, 2.548031064811977e-41]],
  ]],
] as const;

describe('diode KF in SP noise', () => {
  it.each(cases)('matches both native KF values for %s', async (name, bias, options, expected) => {
    const results = await Promise.all(['0', '1e-12'].map(async kf => (await simulate(deck(bias, options, kf))).sParameters!));
    for (const [j, key] of ['Cy_1_1', 'Cy_1_2', 'Cy_2_1', 'Cy_2_2'].entries()) {
      for (let i = 0; i < 3; i++) {
        const [real, imaginary] = expected[j][i];
        for (const sp of results) {
          const actual = sp.vector(key)[i];
          for (const [value, target] of [[actual.real, real], [actual.imaginary, imaginary]]) {
            expect(Math.abs(value - target), `${name} ${key} point ${i}`).toBeLessThanOrEqual(1e-28 + 1e-4 * Math.abs(target));
          }
        }
        expect(results[0].vector(key)[i]).toEqual(results[1].vector(key)[i]);
      }
    }
  });
});
