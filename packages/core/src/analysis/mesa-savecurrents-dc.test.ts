import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, identical to the automatic-inventory ngspice-47 oracle.
const deck = (control: boolean, option = 'savecurrents', save = '') => `MESA DC savecurrents
Vd d 0 0
Vg g 0 -0.5
Z1 d g 0 mod l=1u w=20u
.model mod nmf level=2
.options reltol=1e-10 abstol=1e-14 vntol=1e-12 ${option}
${save ? `${save}\n` : ''}${control ? '.control\nsave all\ndc Vd 0.2 0.8 0.2\necho retained\n.endc' : '.dc Vd 0.2 0.8 0.2'}
.end\n`;

// ngspice-47 -b -r, two identical raw runs. Native names cd/cg/cs map to id/ig/is.
const reference = [
  [0.2, 0.2, -0.5, 2.8110993173654875e-9, -5.821192614397087e-4, 5.821192614397086e-4, -2.811099317365487e-9, -5.821164503403912e-4],
  [0.4, 0.4, -0.5, 4.054107893423645e-9, -7.831772667210582e-4, 7.83177266721058e-4, -4.054107893423644e-9, -7.831732126131646e-4],
  [0.6000000000000001, 0.6000000000000001, -0.5, 5.980869828608278e-9, -8.637278720858785e-4, 8.637278720858787e-4, -5.980869828608277e-9, -8.637218912160501e-4],
  [0.8, 0.8, -0.5, 8.923779525945132e-9, -9.190765185269108e-4, 9.190765185269108e-4, -8.923779525945129e-9, -9.190675947473848e-4],
];

describe('MESA DC savecurrents', () => {
  it.each([false, true])('matches native inventory and values in retained control %s', async control => {
    const result = await simulate(deck(control));
    const sweep = control ? result.control!.runs[0].result.dcSweep! : result.dcSweep!;
    expect([...sweep.deviceVectors.keys()]).toEqual([]);
    expect([...sweep.voltages.keys()].sort()).toEqual(['d', 'g']);
    expect([...sweep.currents.keys()].map(name => name.toLowerCase()).sort()).toEqual(['vd', 'vg']);
    expect([...sweep.sweepValues]).toEqual(reference.map(row => row[0]));
    for (const [i, row] of reference.entries()) {
      const actual = [sweep.voltage('d')[i], sweep.voltage('g')[i], sweep.current('vg')[i], sweep.current('vd')[i]];
      for (const [j, value] of actual.entries()) {
        expect(Math.abs(value - row[j + 1])).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(row[j + 1]));
      }
    }
  });

  it.each([false, true])('preserves explicit currents and savecurrents-off results in control %s', async control => {
    const save = '.save all @z1[id] @z1[ig] @z1[is] @z1[id]';
    const on = await simulate(deck(control, 'savecurrents', save));
    const off = await simulate(deck(control, '', save));
    const sweep = control ? on.control!.runs[0].result.dcSweep! : on.dcSweep!;
    const baseline = control ? off.control!.runs[0].result.dcSweep! : off.dcSweep!;
    expect([...sweep.deviceVectors.keys()].sort()).toEqual(['@z1[id]', '@z1[ig]', '@z1[is]'].sort());
    for (const key of ['@z1[id]', '@z1[ig]', '@z1[is]']) expect([...sweep.deviceVectors.get(key)!]).toEqual([...baseline.deviceVectors.get(key)!]);
    for (const [key, values] of baseline.voltages) expect([...sweep.voltages.get(key)!]).toEqual([...values]);
    for (const [key, values] of baseline.currents) expect([...sweep.currents.get(key)!]).toEqual([...values]);
    for (const [i, row] of reference.entries()) {
      const actual = ['id', 'ig', 'is'].map(key => sweep.deviceVectors.get(`@z1[${key}]`)![i]);
      for (const [j, value] of actual.entries()) expect(Math.abs(value - row[j + 5])).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(row[j + 5]));
      expect(Math.abs(actual[0] + actual[1] + actual[2])).toBeLessThanOrEqual(1e-12);
    }
  });

  it.each(['.op', '.tran 1n 2n', '.ac lin 2 1 2'])('retains the unsupported %s guard', async analysis => {
    await expect(simulate(deck(false).replace('.dc Vd 0.2 0.8 0.2', analysis))).rejects.toThrow(/savecurrents.*MESA/);
  });

  it('retains the unsupported MESA level 3 guard', async () => {
    await expect(simulate(deck(false).replace('nmf level=2', 'nmf level=3'))).rejects.toThrow(/savecurrents.*MESA/);
  });
});
