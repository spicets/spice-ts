import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

// Self-authored MIT decks, identical to ngspice-47 -b -r runs.
// Oracle source: https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/jfet/jfetnoi.c
// Spectral relative error uses a 1e-18 V/sqrt(Hz) numerical floor.
const cases = [
  {
    "typ": "NJF",
    "bias": 0.5,
    "rd": 100,
    "rs": 0,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.221898877045403e-08,
      1.221898877045403e-08,
      1.221898877045403e-08
    ],
    "input": [
      2.032985598305909e-09,
      2.032985598305909e-09,
      2.032985598305909e-09
    ]
  },
  {
    "typ": "NJF",
    "bias": 0.5,
    "rd": 0,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.106203529091443e-08,
      1.106203529091443e-08,
      1.106203529091443e-08
    ],
    "input": [
      2.941715289402881e-09,
      2.941715289402881e-09,
      2.941715289402881e-09
    ]
  },
  {
    "typ": "NJF",
    "bias": 0.5,
    "rd": 100,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.103624934617452e-08,
      1.103624934617452e-08,
      1.103624934617452e-08
    ],
    "input": [
      2.946356762572407e-09,
      2.946356762572407e-09,
      2.946356762572407e-09
    ]
  },
  {
    "typ": "NJF",
    "bias": 1,
    "rd": 100,
    "rs": 0,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.115468258105561e-08,
      1.115468258105561e-08,
      1.115468258105561e-08
    ],
    "input": [
      2.523198502342961e-09,
      2.523198502342961e-09,
      2.523198502342961e-09
    ]
  },
  {
    "typ": "NJF",
    "bias": 1,
    "rd": 0,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.023725185399894e-08,
      1.023725185399894e-08,
      1.023725185399894e-08
    ],
    "input": [
      3.385373173728013e-09,
      3.385373173728013e-09,
      3.385373173728013e-09
    ]
  },
  {
    "typ": "NJF",
    "bias": 1,
    "rd": 100,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.022523527752288e-08,
      1.022523527752288e-08,
      1.022523527752288e-08
    ],
    "input": [
      3.388656192474963e-09,
      3.388656192474963e-09,
      3.388656192474963e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 0.5,
    "rd": 100,
    "rs": 0,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.221898877045403e-08,
      1.221898877045403e-08,
      1.221898877045403e-08
    ],
    "input": [
      2.032985598305909e-09,
      2.032985598305909e-09,
      2.032985598305909e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 0.5,
    "rd": 0,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.106203529091443e-08,
      1.106203529091443e-08,
      1.106203529091443e-08
    ],
    "input": [
      2.941715289402881e-09,
      2.941715289402881e-09,
      2.941715289402881e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 0.5,
    "rd": 100,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.103624934617452e-08,
      1.103624934617452e-08,
      1.103624934617452e-08
    ],
    "input": [
      2.946356762572407e-09,
      2.946356762572407e-09,
      2.946356762572407e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 1,
    "rd": 100,
    "rs": 0,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.115468258105561e-08,
      1.115468258105561e-08,
      1.115468258105561e-08
    ],
    "input": [
      2.523198502342961e-09,
      2.523198502342961e-09,
      2.523198502342961e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 1,
    "rd": 0,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.023725185399894e-08,
      1.023725185399894e-08,
      1.023725185399894e-08
    ],
    "input": [
      3.385373173728013e-09,
      3.385373173728013e-09,
      3.385373173728013e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 1,
    "rd": 100,
    "rs": 150,
    "kf": 0,
    "temp": 27,
    "inst": "",
    "out": [
      1.022523527752288e-08,
      1.022523527752288e-08,
      1.022523527752288e-08
    ],
    "input": [
      3.388656192474963e-09,
      3.388656192474963e-09,
      3.388656192474963e-09
    ]
  },
  {
    "typ": "NJF",
    "bias": 1,
    "rd": 100,
    "rs": 150,
    "kf": 1e-12,
    "temp": 27,
    "inst": "",
    "out": [
      4.87114637473934e-06,
      4.872208738585386e-07,
      4.977300153045495e-08
    ],
    "input": [
      1.614304207111727e-06,
      1.614656275863971e-07,
      1.649483706502073e-08
    ]
  },
  {
    "typ": "NJF",
    "bias": 1,
    "rd": 100,
    "rs": 150,
    "kf": 0,
    "temp": 47,
    "inst": "AREA=2 M=3 DTEMP=20",
    "out": [
      4.372486200696979e-09,
      4.372486200696979e-09,
      4.372486200696979e-09
    ],
    "input": [
      1.57771512947146e-09,
      1.57771512947146e-09,
      1.57771512947146e-09
    ]
  },
  {
    "typ": "PJF",
    "bias": 0.5,
    "rd": 100,
    "rs": 150,
    "kf": 0,
    "temp": 47,
    "inst": "AREA=2 M=3 TEMP=67",
    "out": [
      1.168004486599791e-09,
      1.168004486599791e-09,
      1.168004486599791e-09
    ],
    "input": [
      4.124346240920958e-09,
      4.124346240920958e-09,
      4.124346240920958e-09
    ]
  }
] as const;

function deck(c: typeof cases[number]): string {
  const sign = c.typ === 'NJF' ? 1 : -1;
  return `JFET series noise amplifier
VDD vdd 0 ${sign * 10}
VIN gate 0 DC ${-sign * c.bias} AC 1
Rload vdd out 2k
J1 out gate 0 JMOD ${c.inst}
.model JMOD ${c.typ} (LEVEL=1 VTO=-2 BETA=1m LAMBDA=0.02 RD=${c.rd} RS=${c.rs} KF=${c.kf} AF=1.3)
.temp ${c.temp}
.noise v(out) VIN dec 1 10 100k
.end
`;
}

describe('level-1 JFET series noise', () => {
  it('matches ngspice-47 at three frequencies, including polarity, bias, geometry and temperature', async () => {
    const errors: number[] = [];
    for (const c of cases) {
      const result = (await simulate(deck(c))).noise!;
      for (const [j, i] of [0, 2, 4].entries()) {
        for (const [actual, reference] of [[result.outputNoiseDensity[i], c.out[j]], [result.inputNoiseDensity[i], c.input[j]]]) {
          const error = Math.abs(actual - reference) / Math.max(Math.abs(reference), 1e-18);
          errors.push(error);
          expect(error, JSON.stringify({ c, i, actual, reference })).toBeLessThanOrEqual(0.01);
        }
      }
    }
    console.log(`JFET series parity: ${errors.length} matches, max=${Math.max(...errors)}, rms=${Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)}`);
  });

  it.each(['RD=-1', 'RS=-1', 'RD=1e999', 'RS=1e999'])(
    'rejects invalid %s structurally', async parameter => {
      const key = parameter.slice(0, 2);
      await expect(simulate(deck(cases[2]).replace(new RegExp(`${key}=[^ ]+`), parameter)))
        .rejects.toBeInstanceOf(InvalidCircuitError);
    },
  );

  it('counts each scaled series resistor exactly once at the instance temperature', async () => {
    for (const c of [cases[11], cases[13], cases[14]]) {
      const scale = c.inst ? 6 : 1;
      const temperature = c.inst ? 67 : c.temp;
      const folded = (await simulate(deck(c))).noise!;
      const explicit = deck(c)
        .replace(`J1 out gate 0 JMOD ${c.inst}`, `Rdrain out dp ${c.rd / scale} TEMP=${temperature}\nRsource 0 sp ${c.rs / scale} TEMP=${temperature}\nJ1 dp gate sp JMOD ${c.inst}`)
        .replace(`RD=${c.rd} RS=${c.rs}`, 'RD=0 RS=0');
      const all = (await simulate(explicit)).noise!;
      for (let i = 0; i < all.outputNoiseDensity.length; i++) {
        expect(Math.abs(folded.outputNoiseDensity[i] / all.outputNoiseDensity[i] - 1)).toBeLessThan(1e-8);
      }
      for (const [name, nodes, resistance] of [['Rdrain', 'out dp', c.rd / scale], ['Rsource', '0 sp', c.rs / scale]] as const) {
        const quiet = explicit.replace(`${name} ${nodes} ${resistance} TEMP=${temperature}`, `${name} ${nodes} ${resistance} TEMP=${temperature} NOISY=0`);
        const remaining = (await simulate(quiet)).noise!;
        const ac = (await simulate(explicit.replace(' AC 1\nRload', ` AC 0\nIprobe ${nodes} DC 0 AC 1\nRload`)
          .replace('.noise v(out) VIN dec 1 10 100k', '.ac dec 1 10 100k'))).ac!;
        for (let i = 0; i < all.outputNoiseDensity.length; i++) {
          const actual = all.outputNoiseDensity[i] ** 2 - remaining.outputNoiseDensity[i] ** 2;
          const expected = 4 * 1.380649e-23 * (temperature + 273.15) / resistance * ac.voltage('out')[i].magnitude ** 2;
          expect(Math.abs(actual - expected) / Math.max(expected, 1e-36), JSON.stringify({ c, name, actual, expected })).toBeLessThan(1e-6);
        }
      }
    }
  });
});