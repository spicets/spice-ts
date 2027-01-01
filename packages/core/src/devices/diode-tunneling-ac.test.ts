import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { Diode } from './diode.js';

// Self-authored MIT decks, ngspice-47 a80f6e3e95d51534905b1f23410a951802666656
// (BSD-3-Clause), https://github.com/ngspice/ngspice/tree/ngspice-47/src/spicelib/devices/dio.
// Each deck below was run twice with `ngspice -b <deck>`, adding only this
// control block before .end: set noaskquit; set wr_singlescale; set numdgt=17;
// run; wrdata <file> v(p) i(v1); quit. All 12 rows matched exactly.
// dioload.c computes -JTUN*(exp(-v/(NTUN*vt))-1) and its positive derivative,
// with the same law for JTUNSW (scaled by PJ). Static finite differences below
// independently check the derivative at each loaded operating point.
const cases = [
  {
    "deck": "Self authored MIT diode tunneling AC\nV1 in 0 DC -0.5 AC 1\nR1 in p 10000\nD1 p 0 dm PJ=2\n.model dm D (IS=1e-14 JTUN=1e-6 NTUN=30)\n.ac lin 3 1000 3000\n.end\n",
    "sha256": "7c5e7ab0b6e56632a5f908ebdbef644a709081b31dc6fcabb8620a6b029c95ca",
    "rows": [
      [
        1000.0,
        0.976304943813405,
        0.0,
        -2.3695056186594937e-06,
        0.0
      ],
      [
        2000.0,
        0.976304943813405,
        0.0,
        -2.3695056186594937e-06,
        0.0
      ],
      [
        3000.0,
        0.976304943813405,
        0.0,
        -2.3695056186594937e-06,
        0.0
      ]
    ],
    "model": "JTUN=1e-6",
    "bias": -0.5
  },
  {
    "deck": "Self authored MIT diode tunneling AC\nV1 in 0 DC 0.1 AC 1\nR1 in p 10000\nD1 p 0 dm PJ=2\n.model dm D (IS=1e-14 JTUN=1e-6 NTUN=30)\n.ac lin 3 1000 3000\n.end\n",
    "sha256": "0c9221d16335a6143e6d9a5303b1b8cd5228f4259f9ecb6aa312bb661ef89af7",
    "rows": [
      [
        1000.0,
        0.9887804799504597,
        0.0,
        -1.1219520049540272e-06,
        0.0
      ],
      [
        2000.0,
        0.9887804799504597,
        0.0,
        -1.1219520049540272e-06,
        0.0
      ],
      [
        3000.0,
        0.9887804799504597,
        0.0,
        -1.1219520049540272e-06,
        0.0
      ]
    ],
    "model": "JTUN=1e-6",
    "bias": 0.1
  },
  {
    "deck": "Self authored MIT diode tunneling AC\nV1 in 0 DC -0.5 AC 1\nR1 in p 10000\nD1 p 0 dm PJ=2\n.model dm D (IS=1e-14 JTUNSW=1e-6 NTUN=30)\n.ac lin 3 1000 3000\n.end\n",
    "sha256": "d6341091940b9274b2b9c4905af28ad958fe760430b94baeffcaf9ca62354e0d",
    "rows": [
      [
        1000.0,
        0.9541838629596776,
        0.0,
        -4.581613704032243e-06,
        0.0
      ],
      [
        2000.0,
        0.9541838629596776,
        0.0,
        -4.581613704032243e-06,
        0.0
      ],
      [
        3000.0,
        0.9541838629596776,
        0.0,
        -4.581613704032243e-06,
        0.0
      ]
    ],
    "model": "JTUNSW=1e-6",
    "bias": -0.5
  },
  {
    "deck": "Self authored MIT diode tunneling AC\nV1 in 0 DC 0.1 AC 1\nR1 in p 10000\nD1 p 0 dm PJ=2\n.model dm D (IS=1e-14 JTUNSW=1e-6 NTUN=30)\n.ac lin 3 1000 3000\n.end\n",
    "sha256": "c558829c5ba79a1cd45ed7837ae770e75295e78f4d902d3eca1ed51f756650ec",
    "rows": [
      [
        1000.0,
        0.9777773944756056,
        0.0,
        -2.2222605524394398e-06,
        0.0
      ],
      [
        2000.0,
        0.9777773944756056,
        0.0,
        -2.2222605524394398e-06,
        0.0
      ],
      [
        3000.0,
        0.9777773944756056,
        0.0,
        -2.2222605524394398e-06,
        0.0
      ]
    ],
    "model": "JTUNSW=1e-6",
    "bias": 0.1
  }
];

describe('diode tunneling AC (#3301)', () => {
  it('makes each tunneling contribution observable in the loaded AC response', async () => {
    for (const c of cases) {
      const active = (await simulate(c.deck)).ac!.voltage('p')[0].magnitude;
      const zero = (await simulate(c.deck.replace(c.model, c.model.replace('1e-6', '0')))).ac!.voltage('p')[0].magnitude;
      expect(Math.abs(active - zero)).toBeGreaterThan(1e-3);
    }
  });
  it('keeps explicit zero tunneling AC bit-identical to legacy AC', async () => {
    const base = cases[0].deck.replace(' JTUN=1e-6', '');
    const plain = (await simulate(base)).ac!;
    const zero = (await simulate(base.replace('IS=1e-14', 'IS=1e-14 JTUN=0 JTUNSW=0'))).ac!;
    expect(zero.frequencies).toEqual(plain.frequencies);
    expect(zero.voltage('p')).toEqual(plain.voltage('p'));
    expect(zero.current('V1')).toEqual(plain.current('V1'));
  });
  it('retains typed analysis and model guards for both tunneling components', async () => {
    for (const c of [cases[0], cases[2]]) {
      const tunnel = c.model.startsWith('JTUNSW') ? { JTUNSW: 1e-6 } : { JTUN: 1e-6 };
      expect(() => new Diode('D1', [0, -1], tunnel, false, { THERMAL: 1 })).toThrow(UnsupportedModelParameterError);
      await expect(simulate(c.deck.replace(' NTUN=30', ' NTUN=30 RS=10'))).rejects.toBeInstanceOf(InvalidCircuitError);
      for (const parameter of ['RSW=1', 'CJO=1e-12', 'CJSW=1e-12', 'TT=1e-9', 'LEVEL=2']) {
        await expect(simulate(c.deck.replace(' NTUN=30', ` NTUN=30 ${parameter}`))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
      }
      await expect(simulate(c.deck.replace('.ac lin 3 1000 3000', '.tran 1n 10n'))).rejects.toBeInstanceOf(InvalidCircuitError);
      await expect(simulate(c.deck.replace('.ac lin 3 1000 3000', '.noise v(p) V1 lin 3 1000 3000'))).rejects.toBeInstanceOf(InvalidCircuitError);
    }
  });
  it('checks native AC conductance against finite-difference static current', async () => {
    for (const c of cases) {
      const op = await simulate(c.deck.replace('.ac lin 3 1000 3000', '.op'));
      const v = op.dc!.voltage('p');
      const h = 1e-5;
      const current = async (x: number) => (await simulate(`static derivative
V1 p 0 ${x}
D1 p 0 dm PJ=2
.model dm D (IS=1e-14 ${c.model} NTUN=30)
.op
.end
`)).dc!.current('V1');
      const g = -(await current(v + h) - await current(v - h)) / (2 * h);
      const predicted = 1 / (1 + 10000 * g);
      expect(Math.abs(predicted - c.rows[0][1]), c.model + ' ' + c.bias).toBeLessThan(1e-8 + 1e-5 * Math.abs(c.rows[0][1]));
    }
  });
  it('matches complex native voltage and source current', async () => {
    let vmax = 0, vsum = 0, imax = 0, isum = 0, kcl = 0, n = 0;
    const losses: string[] = [];
    for (const c of cases) {
      const ac = (await simulate(c.deck)).ac!;
      expect(ac.frequencies).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(ac.frequencies[i]).toBe(c.rows[i][0]);
        const v = ac.voltage('p')[i], current = ac.current('V1')[i];
        const vr = v.magnitude * Math.cos(v.phase * Math.PI / 180), vi = v.magnitude * Math.sin(v.phase * Math.PI / 180);
        const ir = current.magnitude * Math.cos(current.phase * Math.PI / 180), ii = current.magnitude * Math.sin(current.phase * Math.PI / 180);
        const ve = Math.hypot(vr - c.rows[i][1], vi - c.rows[i][2]);
        const ie = Math.hypot(ir - c.rows[i][3], ii - c.rows[i][4]);
        expect(Number.isFinite(ve) && Number.isFinite(ie)).toBe(true);
        vmax = Math.max(vmax, ve); vsum += ve * ve; imax = Math.max(imax, ie); isum += ie * ie; n++;
        kcl = Math.max(kcl, Math.hypot(ir + (1 - vr) / 10000, ii - vi / 10000));
        if (ve > 1e-8 + 1e-5 * Math.hypot(c.rows[i][1], c.rows[i][2]) || ie > 1e-12 + 1e-5 * Math.hypot(c.rows[i][3], c.rows[i][4])) losses.push(`${c.model} ${c.bias} ${i}: voltage=${ve}, current=${ie}`);
      }
    }
    console.info(JSON.stringify({ aligned: n, voltageMax: vmax, voltageRms: Math.sqrt(vsum / n), currentMax: imax, currentRms: Math.sqrt(isum / n), kcl, losses }));
    expect(n).toBe(12);
    expect(kcl).toBeLessThanOrEqual(1e-12);
    expect(losses).toEqual([]);
  });
});
