import { describe, expect, it } from 'vitest';
import { UnsupportedModelParameterError } from '../errors.js';
import { simulate } from '../simulate.js';

// ngspice-47 on these decks reports i(VD)=0 for negative NRD and i(VS)=0
// for negative NRS. Reject rather than shorting the corresponding prime node.
const deck = (squares: string) => `* ACM2 negative series resistance
VD d 0 0.3
VG g 0 0.9
VS s 0 0
VB b 0 0.1
M1 d g s b MOD L=1u W=2u M=1 ${squares}
.model MOD NMOS (LEVEL=8 VERSION=3.3.0 ACM=2 RSH=45 VTH0=0.4 LD=0.2u LDIF=0.3u HDIF=0.4u WMLT=0.8 XW=0.1u)
.temp 27
.op
.end`;

describe('BSIM3 ACM2 negative series resistance', () => {
  it.each(['NRD=-1 NRS=0', 'NRD=0 NRS=-1'])('rejects %s', async squares => {
    await expect(simulate(deck(squares))).rejects.toBeInstanceOf(UnsupportedModelParameterError);
  });
});
