import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored test deck, MIT licensed as a project contribution.
// ngspice-47: save this deck and run `ngspice -b deck.cir`.
const deck = (instance: string) => `HFET1 keyword pairs
VD supply 0 1
RD supply d 1000
VG g 0 0.1
Z1 d g 0 h ${instance}
.model h nhfet level=5 vt0=0.15 js1s=1e-12 js1d=1e-12
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.control
set numdgt=15
run
print v(d) i(vd) i(vg)
.endc
.end
`;

async function op(instance: string): Promise<number[]> {
  const result = (await simulate(deck(instance))).dc!;
  return [result.voltage('d'), result.current('VD'), result.current('VG')];
}

function close(actual: number[], expected: number[], relative: number, absolute: number) {
  actual.forEach((value, index) => {
    expect(Math.abs(value - expected[index])).toBeLessThanOrEqual(absolute + relative * Math.abs(expected[index]));
  });
}

describe('HFET1 instance keyword pairs', () => {
  it('accepts native whitespace geometry pairs', async () => {
    const actual = await op('L 2u W 10u');
    close(actual, await op('L=2u W=10u'), 1e-10, 1e-12);
    close(actual, [9.953654977824560e-1, -4.63450221754402e-6, 1.396899967697045e-9], 1e-6, 1e-14);
  });
});
