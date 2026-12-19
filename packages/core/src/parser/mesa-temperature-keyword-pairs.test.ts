import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT fixture. Native reference: ngspice-47, `ngspice -b deck.cir`.
const deck = (instance: string) => `MESA temperature keyword pairs
VD d 0 1
VG g 0 -0.5
Z1 d g 0 zm L=1u W=20u ${instance}
.model zm nmf level=2
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
.op
.control
set numdgt=15
run
print i(vd)
.endc
.end
`;

async function current(instance: string): Promise<number> {
  return (await simulate(deck(instance))).dc!.current('VD');
}

describe('MESA temperature keyword pairs', () => {
  it('accepts whitespace TS and TD in the public simulation API', async () => {
    expect(await current('TS 40 TD 60')).toBe(await current('TS=40 TD=60'));
  });
});
