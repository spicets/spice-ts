import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

// Self-authored ngspice-47 oracle deck, MIT license.
const deck = `model level native literal oracle
VDD supply 0 5
RD supply drain 1k
VG gate 0 2
M1 drain gate 0 0 mod W=10u L=10u
.model mod NMOS (LEVEL=0k002 VTO=1 KP=50u NSUB=1e16)
.op
.control
set numdgt=17
op
print v(drain)
.endc
.end`;

describe('native model LEVEL literals (#2868)', () => {
  it('selects MOS1 for 0k002 through the public parser', () => {
    expect(parse(deck).compile().models.get('mod')!.params.LEVEL).toBe(1);
  });

  it('matches the ngspice-47 operating point for 0k002', async () => {
    expect(Math.abs((await simulate(deck)).dc!.voltage('drain') - 4.97499999501499968)).toBeLessThanOrEqual(1e-12);
  });
});
