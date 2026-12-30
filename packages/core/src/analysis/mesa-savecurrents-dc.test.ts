import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, identical to the automatic-inventory ngspice-47 oracle.
const deck = (control: boolean, option = 'savecurrents', save = '') => `MESA DC savecurrents
Vd d 0 0
Vg g 0 -0.5
Z1 d g 0 mod l=1u w=20u
.model mod nmf level=2
.options reltol=1e-10 abstol=1e-14 vntol=1e-12 ${option}
${save}
${control ? '.control\nsave all\ndc Vd 0.2 0.8 0.2\necho retained\n.endc' : '.dc Vd 0.2 0.8 0.2'}
.end`;

describe('MESA DC savecurrents', () => {
  it.each([false, true])('omits automatic MESA vectors in retained control %s', async control => {
    const result = await simulate(deck(control));
    const sweep = control ? result.control!.runs[0].result.dcSweep! : result.dcSweep!;
    expect([...sweep.deviceVectors.keys()]).toEqual([]);
    expect([...sweep.voltages.keys()].sort()).toEqual(['d', 'g']);
    expect([...sweep.currents.keys()].sort()).toEqual(['vd', 'vg']);
  });
});
