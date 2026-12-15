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

describe('ordinary model numeric literals (#2793)', () => {
  it('uses the ngspice numeric prefix through the public parser', () => {
    expect(parse(deck).compile().models.get('dd')!.params.IS).toBe(1e-12);
  });

  it('matches ngspice diode operating current', async () => {
    const current = (await simulate(deck)).dc!.current('V2');
    const native = -1.1871962896470731e-2;
    expect(Math.abs(current - native)).toBeLessThanOrEqual(Math.abs(native) * 1e-8);
  });
});
