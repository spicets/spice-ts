import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck. ngspice-47: ngspice -b <deck>.
const deck = `XSPICE real numeric oracle
V1 in 0 1
A1 in out gain1
R1 out 0 1k
.model gain1 gain(gain=1k5)
.op
.control
set numdgt=17
op
print v(out)
.endc
.end`;

describe('XSPICE native real literals (#2817)', () => {
  it('matches ngspice and the explicit value for an embedded suffix', async () => {
    const actual = (await simulate(deck)).dc!.voltage('out');
    const explicit = (await simulate(deck.replace('gain=1k5', 'gain=1000'))).dc!.voltage('out');
    expect(Math.abs(actual - 1000)).toBeLessThanOrEqual(1000e-10);
    expect(Math.abs(actual - explicit)).toBeLessThanOrEqual(1000e-10);
  });
});
