import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, ngspice-47, each sweep captured twice.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/vdmos/vdmosask.c#L95-L100
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/vdmos/vdmosload.c#L377-L385
// ngspice licence: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
const gm = [0.04949999999931255, 0, 0.05049999989591174, 0.10199999978976235,
  0.1544999996815518, 0.20799999957128007, 0.2099999995887999, 0.21199999958488372];
const gds = [0.20025000000013893, 0.20000000002061158, 0.1532500000210238, 0.10500000002143602,
  0.05525000002184824, 0.004000000022260489, 0.004000000000824462, 0.004000000000824462];
function near(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-6 * Math.abs(expected) + 1e-12);
}

describe('VDMOS saved derivatives', () => {
  it('saves the operating point derivatives', async () => {
    const result = await simulate(`VDMOS self-authored MIT
Vd d 0 3
Vg g 0 4
M1 d g 0 0 VM
.model VM VDMOS(VTO=2 KP=0.1 LAMBDA=0.02)
.save all @m1[gm] @m1[gds]
.op
.end`);
    near(result.dc!.deviceVectors.get('@m1[gm]')![0], gm[7]);
    near(result.dc!.deviceVectors.get('@m1[gds]')![0], gds[7]);
  });

  it.each([[1, 1], [1, 3], [-1, 1], [-1, 3]])('matches DC sweep polarity %i multiplier %i', async (sign, m) => {
    const model = sign === 1 ? 'VDMOS(VTO=2 KP=0.1 LAMBDA=0.02)' : 'VDMOS(pchan VTO=-2 KP=0.1 LAMBDA=0.02)';
    const deck = `VDMOS self-authored MIT
Vd d 0 ${3 * sign}
Vg g 0 ${4 * sign}
M1 d g 0 0 VM m=${m}
.model VM ${model}
.save all SAVED
.dc Vd ${-0.5 * sign} ${3 * sign} ${0.5 * sign}
.end`;
    const saved = (await simulate(deck.replace('SAVED', '@m1[gm] @m1[gds]'))).dcSweep!;
    const plain = (await simulate(deck.replace('SAVED', ''))).dcSweep!;
    expect(saved.sweepValues.length).toBe(8);
    for (const [key, refs] of [['gm', gm], ['gds', gds]] as const) {
      const actual = saved.deviceVectors.get(`@m1[${key}]`)!;
      expect(actual.length).toBe(8);
      refs.forEach((value, i) => near(actual[i], value * m));
      expect(plain.deviceVectors.has(`@m1[${key}]`)).toBe(false);
    }
    expect(saved.voltages).toEqual(plain.voltages);
    expect(saved.currents).toEqual(plain.currents);
    const op = (await simulate(deck.replace('SAVED', '@m1[gm] @m1[gds]').replace(/\.dc Vd[^\n]+/, '.op'))).dc!;
    near(op.deviceVectors.get('@m1[gm]')![0], gm[7] * m);
    near(op.deviceVectors.get('@m1[gds]')![0], gds[7] * m);
  });

  it('retains control OP and DC vectors', async () => {
    const result = await simulate(`VDMOS self-authored MIT
Vd d 0 3
Vg g 0 4
M1 d g 0 0 VM
.model VM VDMOS(VTO=2 KP=0.1 LAMBDA=0.02)
.control
save all @m1[gm] @m1[gds]
op
dc Vd -0.5 3 0.5
let copy = @m1[gm]
let residual = vecmax(abs(copy - @m1[gm]))
echo residual $&residual
.endc
.end`);
    expect(result.control!.output).toEqual(['residual 0']);
    const op = result.control!.runs[0].result.dc!;
    near(op.deviceVectors.get('@m1[gm]')![0], gm[7]);
    near(op.deviceVectors.get('@m1[gds]')![0], gds[7]);
    const sweep = result.control!.runs[1].result.dcSweep!;
    for (const [key, refs] of [['gm', gm], ['gds', gds]] as const) {
      const actual = sweep.deviceVectors.get(`@m1[${key}]`)!;
      expect(actual.length).toBe(8);
      refs.forEach((value, i) => near(actual[i], value));
    }
  });

  it.each(['.tran 1n 2n', '.ac lin 2 1k 2k'])('rejects saved derivatives for %s', async analysis => {
    await expect(simulate(`VDMOS unsupported MIT
Vd d 0 3
Vg g 0 4
M1 d g 0 0 VM
.model VM VDMOS(VTO=2 KP=0.1 LAMBDA=0.02)
.save @m1[gm]
${analysis}
.end`)).rejects.toThrow(/Unsupported saved device vector/);
  });

  it('rejects self-heated derivative saves', async () => {
    await expect(simulate(`VDMOS unsupported MIT
Vd d 0 3
Vg g 0 4
M1 d g 0 tj tc VM thermal
.model VM VDMOS(VTO=2 KP=0.1 RTHJC=1 RTHCA=2)
.save @m1[gds]
.op
.end`)).rejects.toThrow(/Unsupported saved device vector/);
  });
});
