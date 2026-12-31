import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

describe('BSIM4 WPEMOD=1 MOBMOD=1 static', () => {
  it.each(['nmos', 'pmos'])('runs a public OP and DC sweep for %s', async kind => {
    const sign = kind === 'nmos' ? 1 : -1;
    const deck = `WPE MOBMOD1
.model dut ${kind} level=54 version=4.8.2 wpemod=1 mobmod=1 web=0.5 wec=0.25 kvth0we=0.1 k2we=0.01 ku0we=0.1
Vd d 0 ${sign * 0.7}
Vg g 0 ${sign * 1.1}
Vs s 0 0
Vb b 0 ${sign * -0.2}
M1 d g s b dut l=1u w=2u sca=0.1 scb=0.2 scc=0.3
.op
.dc Vg ${sign * 0.2} ${sign * 1.2} ${sign * 0.2}
.end`;
    const result = await simulate(deck);
    expect(Number.isFinite(result.dc!.current('Vd'))).toBe(true);
    expect([...result.dcSweep!.current('Vd')].every(Number.isFinite)).toBe(true);
  });
});
