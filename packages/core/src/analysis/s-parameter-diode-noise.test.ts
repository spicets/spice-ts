import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

// Independently authored MIT-licensed deck. Reference: ngspice-47, ngspice -b on this exact text.
const DECK = `diode sp noise
V1 in 0 dc 0.7 ac 1 portnum 1 z0 50
V2 out 0 dc 0 ac 0 portnum 2 z0 75
D1 in out dm
C1 in 0 1n
C2 out 0 2n
.model dm D(is=1e-12)
.sp dec 1 1k 100k 1
.control
set numdgt=16
run
print cy_1_1 cy_1_2 cy_2_1 cy_2_2
.endc
.end
`;

describe('.sp diode noise', () => {
  it('matches ngspice shot-noise correlation at three frequencies', async () => {
    const sp = (await simulate(DECK)).sParameters!;
    for (const [name, sign] of [['Cy_1_1', 1], ['Cy_1_2', -1], ['Cy_2_1', -1], ['Cy_2_2', 1]] as const) {
      for (const value of sp.vector(name)) {
        expect(Number.isFinite(value.real)).toBe(true);
        expect(Math.abs(value.real - sign * 4.04886615248976e-22)).toBeLessThanOrEqual(1e-28 + 1e-4 * 4.04886615248976e-22);
        expect(Math.abs(value.imaginary)).toBeLessThanOrEqual(1e-28);
      }
    }
  });
});
// Each variant is byte-identical to its ngspice-47 oracle deck, including output commands.
const network = (bias: string, instance: string, options: string) => `diode sp noise
V1 in 0 dc ${bias} ac 1 portnum 1 z0 50
V2 out 0 dc 0 ac 0 portnum 2 z0 75
D1 in x dm ${instance}
R1 x out 200
C1 x 0 1u
.model dm D(is=1e-12)
${options}
.sp dec 1 1k 100k 1
.control
set numdgt=16
run
print cy_1_1 cy_1_2 cy_2_1 cy_2_2
.endc
.end
`;

const oracles: Record<string, number[][]> = {
  "forward": [
    [
      6.702305083150837e-23,
      -5.750029778381448e-23,
      7.577966110793808e-24,
      6.196314082133388e-23
    ],
    [
      1.595011437049746e-22,
      -9.082575610566704e-24,
      1.196992934443042e-23,
      7.957631371042552e-23
    ],
    [
      1.766453068078439e-22,
      -1.065976225329487e-25,
      1.404850413267352e-24,
      8.28415530702249e-23
    ]
  ],
  "reverse": [
    [
      4.805933588730602e-31,
      -1.863388466758125e-31,
      -2.260748992746263e-31,
      5.074541897713535e-23
    ],
    [
      4.805933589452006e-31,
      -3.024241764009943e-33,
      -3.669149854566603e-32,
      8.235878754360543e-23
    ],
    [
      4.8059335894637875e-31,
      -3.043200285805028e-35,
      -3.692151209258232e-33,
      8.287508252971807e-23
    ]
  ],
  "zero": [
    [
      2.0220657772489806e-39,
      -2.022065716275226e-39,
      3.2032885301480934e-31,
      5.0745418486526676e-23
    ],
    [
      3.281771846448347e-41,
      -3.281771822754395e-41,
      5.198872476143243e-32,
      8.235878753256651e-23
    ],
    [
      3.3023447863436105e-43,
      -3.302344824649551e-43,
      5.2314634349236904e-33,
      8.287508252960646e-23
    ]
  ],
  "area": [
    [
      6.999819402149871e-23,
      -6.153836063930407e-23,
      6.732121612674529e-24,
      6.476517205852615e-23
    ],
    [
      1.8694809505586836e-22,
      -1.267680906015374e-23,
      1.3868068529453505e-23,
      7.914863542934084e-23
    ],
    [
      2.169125938563066e-22,
      -1.576714573717729e-25,
      1.7248808951801295e-24,
      8.283391662333054e-23
    ]
  ],
  "hot": [
    [
      8.372643307028976e-23,
      -7.433360329809929e-23,
      7.474593880998638e-24,
      7.760151263068136e-23
    ],
    [
      2.3476022324033125e-22,
      -1.721614823587112e-23,
      1.7311647834714652e-23,
      9.29030637019459e-23
    ],
    [
      2.796994657044423e-22,
      -2.211753951273711e-25,
      2.224022759150674e-24,
      9.745595291232964e-23
    ]
  ]
};

describe('diode noise support boundaries', () => {
  it.each(['rs=5', 'rsw=5', 'kf=1e-12'])('rejects used %s with a typed error', async parameter => {
    const deck = DECK.replace('.model dm D(is=1e-12)', `.model dm D(is=1e-12 ${parameter})`);
    await expect(simulate(deck)).rejects.toThrow(InvalidCircuitError);
    await expect(simulate(deck)).rejects.toThrow(/D1/);
  });

  it('does not reject an unused unsupported diode model', async () => {
    const deck = DECK.replace('.model dm D(is=1e-12)', '.model dm D(is=1e-12)\n.model bad D(rs=2 rsw=5 kf=1e-12)');
    expect((await simulate(deck)).sParameters!.vector('Cy_1_1')[0].real).toBeGreaterThan(0);
    await expect(simulate(deck.replace('D1 in out dm', 'D1 in out bad'))).rejects.toThrow(InvalidCircuitError);
  });

  it('rejects a self-heating diode with a typed error', async () => {
    const deck = DECK.replace('D1 in out dm', 'D1 in out tj dm thermal')
      .replace('.model dm D(is=1e-12)', '.model dm D(is=1e-12 rth0=100)');
    await expect(simulate(deck)).rejects.toThrow(InvalidCircuitError);
    await expect(simulate(deck)).rejects.toThrow(/D1/);
  });

  it('keeps ordinary SP available with an unsupported noise model', async () => {
    const deck = DECK.replace('D(is=1e-12)', 'D(is=1e-12 kf=1e-12)').replace('.sp dec 1 1k 100k 1', '.sp dec 1 1k 100k 0')
      .replace('print cy_1_1 cy_1_2 cy_2_1 cy_2_2', 'print s_1_1');
    expect((await simulate(deck)).sParameters!.vector('S_1_1')).toHaveLength(3);
  });
});

describe('diode and resistor Cy oracle', () => {
  const cases = [
    ['forward', '.7', '', ''],
    ['reverse', '-.5', '', ''],
    ['zero', '0', '', ''],
    ['area', '0.7', 'area=3 m=2', ''],
    ['hot', '0.7', '', '.options temp=80'],
  ];
  it.each(cases)('matches ngspice-47 for %s', async (name, bias, instance, options) => {
    const sp = (await simulate(network(bias, instance, options))).sParameters!;
    for (let i = 0; i < 3; i++) {
      const [a, b, c, d] = oracles[name][i];
      const expected = [[a, 0], [b, c], [b, -c], [d, 0]];
      for (const [j, key] of ['Cy_1_1', 'Cy_1_2', 'Cy_2_1', 'Cy_2_2'].entries()) {
        const actual = sp.vector(key)[i];
        for (const [value, target] of [[actual.real, expected[j][0]], [actual.imaginary, expected[j][1]]]) {
          expect(Math.abs(value - target), `${name} ${key} point ${i}`).toBeLessThanOrEqual(1e-28 + 1e-4 * Math.abs(target));
        }
      }
      const c12 = sp.vector('Cy_1_2')[i], c21 = sp.vector('Cy_2_1')[i];
      expect(c12.real).toBeCloseTo(c21.real, 30);
      expect(c12.imaginary).toBeCloseTo(-c21.imaginary, 30);
      expect(sp.vector('Cy_1_1')[i].real).toBeGreaterThanOrEqual(0);
      expect(sp.vector('Cy_2_2')[i].real).toBeGreaterThanOrEqual(0);
    }
  });
});
