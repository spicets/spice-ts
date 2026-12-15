import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored oracle deck, MIT license. Run with ngspice-47 -b.
const deck = `model numeric literal oracle
V2 in 0 0.6
D1 in 0 dd
.model dd D(IS=1p5 N=1)
.op
.control
set numdgt=17
op
print @dd[is] i(V2)
.endc
.end`;

const readbackDeck = `model readback oracle MIT
R1 1 0 rm
Q1 2 3 0 qm
M1 4 5 0 0 mm
V1 1 0 1
V2 2 0 1
V3 3 0 0
V4 4 0 1
V5 5 0 1
.model rm R (RSH=1k5 TC1=-2m5)
.model qm NPN (BF=+2.5e1k5 IS=1p5)
.model mm NMOS (LEVEL=1 KP=1e2u5 VTO=-2m5 LAMBDA=2kOhm)
.control
set numdgt=17
op
print @rm[rsh] @rm[tc1] @qm[bf] @qm[is] @mm[kp] @mm[vto] @mm[lambda]
.endc
.end`;

describe('ordinary model numeric literals (#2793)', () => {
  it('matches ngspice-47 R, BJT and MOS1 model readbacks', () => {
    const models = parse(readbackDeck).compile().models;
    expect(models.get('rm')!.params).toMatchObject({ RSH: 1000, TC1: -0.002 });
    expect(models.get('qm')!.params).toMatchObject({ BF: 25000, IS: 1e-12 });
    expect(models.get('mm')!.params).toMatchObject({ LEVEL: 1, KP: 1e-4, VTO: -0.002, LAMBDA: 2000 });
  });

  it('retains numparam expressions and bare model flags', () => {
    const circuit = parse('numparam\n.param x=2\n.model d D(IS={x*1e-12} N=1)\n.model m NMOS(level=4 xpart)\n.end');
    const models = circuit.compile().models;
    expect(models.get('d')!.params.IS).toBe(2e-12);
    expect(models.get('m')!.params).toMatchObject({ LEVEL: 4, XPART: 1 });
  });
  it('uses the ngspice numeric prefix through the public parser', () => {
    expect(parse(deck).compile().models.get('dd')!.params.IS).toBe(1e-12);
  });

  it('matches ngspice diode operating current', async () => {
    const current = (await simulate(deck)).dc!.current('V2');
    const native = -1.1871962896470731e-2;
    expect(Math.abs(current - native)).toBeLessThanOrEqual(Math.abs(native) * 1e-8);
  });
});
