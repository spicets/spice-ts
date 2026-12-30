import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';

describe('BSIM3 prime node namespace', () => {
  it('rejects a user drain node that aliases the internal drain', async () => {
    const deck = `* collision
VD M1.DRAIN 0 0.3
VG g 0 0.9
VS s 0 0
M1 M1.DRAIN g s 0 mod L=1u W=2u
.model mod NMOS (LEVEL=8 VERSION=3.3.0 RSH=1e9)
.op
.end`;
    await expect(simulate(deck)).rejects.toBeInstanceOf(InvalidCircuitError);
  });
});
