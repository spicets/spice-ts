import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47, https://ngspice.sourceforge.io/,
// ngspice -b <deck>. Control commands: set numdgt=16; op; print v(ctrl)
// v(ref) v(out) i(e1); ac dec 1 100 10k; print frequency and those four
// vectors; run; setplot disto2; print frequency and the four vectors (HD2);
// setplot disto3; print frequency and the four vectors (HD3); quit.
const deck = (gain: number) => `Self-authored MIT VCVS diode distortion
V1 in 0 DC 0.6 AC 0.01 DISTOF1 0.01
D1 in ctrl DM
R1 ctrl 0 100
C1 ctrl 0 1n
E1 out 0 ctrl ref ${gain}
R3 ctrl ref 330
R4 ref 0 220
C3 ref 0 2n
R2 out 0 1k
C2 out 0 10n
.model DM D IS=1e-14 TT=1n CJO=5p
.op
.ac dec 1 100 10k
.disto dec 1 100 10k
.end`;

// Raw ngspice OP and complex AC, HD2, HD3 vectors, in control-command order.
const references = [
  {
    "gain": 2,
    "op": [
      0.007513116152820361,
      0.0030052464611281444,
      0.009015739383384434,
      -9.015739383384435e-06
    ],
    "vectors": [
      [
        [
          0.00225091635631396,
          -1.188466912666896e-07
        ],
        [
          0.0022509152237489864,
          -1.188465225922228e-06
        ],
        [
          0.002250801996642285,
          -1.18829660467516e-05
        ]
      ],
      [
        [
          0.0009003665098665796,
          -1.968879546296506e-07
        ],
        [
          0.0009003628236104066,
          -1.968872756980955e-06
        ],
        [
          0.0008999943223188988,
          -1.968194052940401e-05
        ]
      ],
      [
        [
          0.002701099692894761,
          1.5608252672592212e-07
        ],
        [
          0.00270110480027716,
          1.5608150621174531e-06
        ],
        [
          0.002701615348646772,
          1.559794896530481e-05
        ]
      ],
      [
        [
          -2.701098712199322e-06,
          -1.712759243034958e-08
        ],
        [
          -2.701006731374505e-06,
          -1.712762350046545e-07
        ],
        [
          -2.691814868270678e-06,
          -1.713072935392131e-06
        ]
      ],
      [
        [
          0.0001306438493869595,
          -1.01491485499138e-08
        ],
        [
          0.0001306436606696248,
          -1.014908658491018e-07
        ],
        [
          0.00013062481184742677,
          -1.014289862174923e-06
        ]
      ],
      [
        [
          5.225753265654439e-05,
          -2.139621002067413e-08
        ],
        [
          5.2256754453296226e-05,
          -2.139592706404535e-07
        ],
        [
          5.217903703049906e-05,
          -2.136766895401613e-06
        ]
      ],
      [
        [
          0.00015677263346083024,
          2.249412294152068e-08
        ],
        [
          0.00015677381243265714,
          2.2493680958270347e-07
        ],
        [
          0.00015689154963385542,
          2.2449540664533804e-06
        ]
      ],
      [
        [
          -1.567723507913447e-07,
          -1.992557137199399e-09
        ],
        [
          -1.567455460395169e-07,
          -1.99257151061307e-08
        ],
        [
          -1.540704571527288e-07,
          -1.994006899624689e-07
        ]
      ],
      [
        [
          2.11832622806913e-06,
          2.2983548438905092e-10
        ],
        [
          2.1183333385997477e-06,
          2.2983374902436344e-09
        ],
        [
          2.119044003772614e-06,
          2.296602589274446e-08
        ]
      ],
      [
        [
          8.473303271489919e-07,
          -3.297213364245008e-10
        ],
        [
          8.473169278711367e-07,
          -3.297153627108328e-09
        ],
        [
          8.459798104545105e-07,
          -3.291193713143158e-08
        ]
      ],
      [
        [
          2.5419918018402768e-06,
          1.1191136416271035e-09
        ],
        [
          2.5420328214572224e-06,
          1.1190982234703924e-08
        ],
        [
          2.5461283866362068e-06,
          1.1175592604835209e-07
        ]
      ],
      [
        [
          -2.541970707045106e-09,
          -4.903453026250847e-11
        ],
        [
          -2.539923371002722e-09,
          -4.903528804591527e-10
        ],
        [
          -2.33547342887503e-09,
          -4.911094866779998e-09
        ]
      ]
    ]
  },
  {
    "gain": -2,
    "op": [
      0.007513116152820361,
      0.0030052464611281444,
      -0.009015739383384434,
      9.015739383384435e-06
    ],
    "vectors": [
      [
        [
          0.00225091635631396,
          -1.188466912666896e-07
        ],
        [
          0.0022509152237489864,
          -1.188465225922228e-06
        ],
        [
          0.002250801996642285,
          -1.18829660467516e-05
        ]
      ],
      [
        [
          0.0009003665098665796,
          -1.968879546296506e-07
        ],
        [
          0.0009003628236104066,
          -1.968872756980955e-06
        ],
        [
          0.0008999943223188988,
          -1.968194052940401e-05
        ]
      ],
      [
        [
          -0.002701099692894761,
          -1.560825267259221e-07
        ],
        [
          -0.00270110480027716,
          -1.560815062117453e-06
        ],
        [
          -0.002701615348646772,
          -1.559794896530481e-05
        ]
      ],
      [
        [
          2.7010987121993224e-06,
          1.7127592430349576e-08
        ],
        [
          2.7010067313745046e-06,
          1.7127623500465454e-07
        ],
        [
          2.691814868270678e-06,
          1.7130729353921309e-06
        ]
      ],
      [
        [
          0.0001306438493869595,
          -1.01491485499138e-08
        ],
        [
          0.0001306436606696248,
          -1.014908658491018e-07
        ],
        [
          0.00013062481184742677,
          -1.014289862174923e-06
        ]
      ],
      [
        [
          5.225753265654439e-05,
          -2.139621002067413e-08
        ],
        [
          5.2256754453296226e-05,
          -2.139592706404535e-07
        ],
        [
          5.217903703049906e-05,
          -2.136766895401613e-06
        ]
      ],
      [
        [
          -0.0001567726334608302,
          -2.249412294152068e-08
        ],
        [
          -0.0001567738124326571,
          -2.249368095827035e-07
        ],
        [
          -0.0001568915496338554,
          -2.24495406645338e-06
        ]
      ],
      [
        [
          1.567723507913447e-07,
          1.9925571371993994e-09
        ],
        [
          1.5674554603951688e-07,
          1.99257151061307e-08
        ],
        [
          1.5407045715272885e-07,
          1.9940068996246888e-07
        ]
      ],
      [
        [
          2.11832622806913e-06,
          2.2983548438905092e-10
        ],
        [
          2.1183333385997477e-06,
          2.2983374902436344e-09
        ],
        [
          2.119044003772614e-06,
          2.296602589274446e-08
        ]
      ],
      [
        [
          8.473303271489919e-07,
          -3.297213364245008e-10
        ],
        [
          8.473169278711367e-07,
          -3.297153627108328e-09
        ],
        [
          8.459798104545105e-07,
          -3.291193713143158e-08
        ]
      ],
      [
        [
          -2.541991801840277e-06,
          -1.119113641627104e-09
        ],
        [
          -2.542032821457222e-06,
          -1.119098223470392e-08
        ],
        [
          -2.546128386636207e-06,
          -1.117559260483521e-07
        ]
      ],
      [
        [
          2.5419707070451062e-09,
          4.903453026250847e-11
        ],
        [
          2.5399233710027224e-09,
          4.903528804591527e-10
        ],
        [
          2.3354734288750304e-09,
          4.911094866779998e-09
        ]
      ]
    ]
  }
];

describe('linear VCVS diode distortion', () => {
  it.each(references)('matches ngspice with gain $gain and a loaded differential control', async ({ gain, op, vectors }) => {
    const result = await simulate(deck(gain));
    const actualOp = [result.dc!.voltage('ctrl'), result.dc!.voltage('ref'),
      result.dc!.voltage('out'), result.dc!.current('E1')];
    const errors: number[] = [];
    function compare(real: number, imaginary: number, reference: number[]) {
      const error = Math.hypot(real - reference[0], imaginary - reference[1]);
      const magnitude = Math.hypot(reference[0], reference[1]);
      expect(Number.isFinite(error)).toBe(true);
      expect(error).toBeLessThanOrEqual(1e-4 * magnitude + 1e-10);
      errors.push(error / magnitude);
    }
    actualOp.forEach((value, i) => compare(value, 0, [op[i], 0]));
    expect(result.ac!.frequencies).toHaveLength(3);
    result.ac!.frequencies.forEach((frequency, i) => {
      expect(frequency).toBeCloseTo([100, 1000, 10000][i], 7);
    });
    expect(result.distortion!.frequencies).toEqual([100, 1000, 10000]);
    for (let signal = 0; signal < 4; signal++) {
      const name = ['ctrl', 'ref', 'out', 'E1'][signal];
      const ac = signal === 3 ? result.ac!.current(name) : result.ac!.voltage(name);
      expect(ac).toHaveLength(3);
      ac.forEach((value, i) => compare(value.magnitude * Math.cos(value.phase * Math.PI / 180),
        value.magnitude * Math.sin(value.phase * Math.PI / 180), vectors[signal][i]));
      for (const product of [2, 3] as const) {
        const values = signal === 3 ? result.distortion!.current(name, product)
          : result.distortion!.voltage(name, product);
        expect(values).toHaveLength(3);
        values.forEach((value, i) => compare(value.real, value.imaginary,
          vectors[(product - 1) * 4 + signal][i]));
      }
    }
    expect(errors).toHaveLength(40);
    console.log(`gain=${gain} comparisons=${errors.length} max-relative=${Math.max(...errors)} rms-relative=${Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)} losses=0`);
  });

  it('returns zero distortion in a linear VCVS RLC circuit', async () => {
    const result = await simulate(`Linear RLC VCVS
V1 in 0 DC 0 DISTOF1 0.01
R1 in ctrl 1k
L1 ctrl 0 1m
E1 out 0 ctrl 0 2
R2 out 0 1k
C1 out 0 10n
.disto dec 1 100 10k
.end`);
    for (const product of [2, 3] as const) {
      for (const values of [result.distortion!.voltage('out', product), result.distortion!.current('E1', product)]) {
        expect(values).toEqual(Array.from({ length: 3 }, () => ({ real: 0, imaginary: 0 })));
      }
    }
  });

  it.each(['E1 out 0 POLY(1) in 0 0 0 1', 'E1 out 0 VALUE={V(in)*V(in)}'])(
    'rejects nonlinear controlled source %s', async (source) => {
      await expect(simulate(`Nonlinear controlled source
V1 in 0 DC 0 DISTOF1 0.01
${source}
R1 out 0 1k
.disto dec 1 100 10k
.end`)).rejects.toThrow('BehavioralVoltageSource');
    },
  );
});
