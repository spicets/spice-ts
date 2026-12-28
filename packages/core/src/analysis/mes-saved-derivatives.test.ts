import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT netlists, reference ngspice-47, each run twice.
const cases = [
  [2, -0.5, 2, 3, 27, 0.00534863258026159558, 0.000046551724137931051],
  [-0.5, -0.5, 2, 3, 27, -0.0043096354166666647, 0.0110624131944444433],
  [0.2, -1, 1, 1, 27, 0.000475970861275476433, 0.00116055156695156697],
  [2, -3, 1, 1, 27, 0, 0],
  [2, -0.5, 2, 3, 80, 0.00534863258026159558, 0.000046551724137931051],
] as const;

function near(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-10 ? 1e-6 * Math.abs(expected) : 1e-12);
}

describe('MES saved derivatives', () => {
  it.each(cases)('matches ngspice vd=%s vg=%s area=%s m=%s temp=%s', async (vd, vg, area, m, temp, gm, gds) => {
    const result = await simulate(`MES derivatives MIT
Vd d 0 ${vd}
Vg g 0 ${vg}
Z1 d g 0 MOD ${area} M=${m}
.model MOD NMF(VTO=-2 BETA=1m LAMBDA=0.01)
.temp ${temp}
.save @Z1[GM] @z1[gds]
.op
.end`);
    near(result.dc!.deviceVectors.get('@z1[gm]')![0], gm);
    near(result.dc!.deviceVectors.get('@z1[gds]')![0], gds);
  });

  it('saves aligned sweep values without changing other outputs', async () => {
    const deck = `MES sweep MIT
Vd d 0 2
Vg g 0 -0.5
Z1 d g 0 MOD 2 M=3
.model MOD NMF(VTO=-2 BETA=1m LAMBDA=0.01)
.save all @z1[cd] @z1[cg] @z1[is] SAVE_DERIVATIVES
.dc Vg -1 -0.5 0.25
.end`;
    const saved = (await simulate(deck.replace('SAVE_DERIVATIVES', '@z1[gm] @z1[gds]'))).dcSweep!;
    const plain = (await simulate(deck.replace('SAVE_DERIVATIVES', ''))).dcSweep!;
    expect(Array.from(saved.sweepValues)).toEqual([-1, -0.75, -0.5]);
    for (const [key, values] of [['gm', [0.00416449704142011785, 0.00480495867768595143, 0.00534863258026159558]], ['gds', [0.0000230769230769230757, 0.0000340909090909090922, 0.000046551724137931051]]] as const) {
      values.forEach((value, i) => near(saved.deviceVectors.get(`@z1[${key}]`)![i], value));
      expect(plain.deviceVectors.has(`@z1[${key}]`)).toBe(false);
    }
    expect(saved.voltages).toEqual(plain.voltages);
    expect(saved.currents).toEqual(plain.currents);
    for (const key of ['cd', 'cg', 'is']) expect(saved.deviceVectors.get(`@z1[${key}]`)).toEqual(plain.deviceVectors.get(`@z1[${key}]`));
  });

  it('retains the saved control sweep vectors', async () => {
    const result = await simulate(`MES control sweep MIT
Vd d 0 2
Vg g 0 -0.5
Z1 d g 0 MOD 2 M=3
.model MOD NMF(VTO=-2 BETA=1m LAMBDA=0.01)
.control
save all @z1[gm] @z1[gds]
dc Vg -1 -0.5 0.25
let copy = @z1[gm]
let residual = vecmax(abs(copy - @z1[gm]))
echo residual $&residual
.endc
.end`);
    expect(result.control!.output).toEqual(['residual 0']);
    const sweep = result.control!.runs[0].result.dcSweep!;
    for (const [key, values] of [['gm', [0.00416449704142011785, 0.00480495867768595143, 0.00534863258026159558]], ['gds', [0.0000230769230769230757, 0.0000340909090909090922, 0.000046551724137931051]]] as const) {
      values.forEach((value, i) => near(sweep.deviceVectors.get(`@z1[${key}]`)![i], value));
    }
  });

  it('reads unsaved operating-point and final sweep derivatives repeatedly', async () => {
    const result = await simulate(`MES live read MIT
Vd d 0 2
Vg g 0 -0.5
Z1 d g 0 MOD 2 M=3
.model MOD NMF(VTO=-2 BETA=1m LAMBDA=0.01)
.control
op
let first = @Z1[GM]
let second = @z1[gm]
let output = @z1[gds]
echo op $&first $&second $&output
dc Vg -1 -0.5 0.25
let lastgm = @z1[gm]
let lastgds = @z1[gds]
echo dc $&lastgm $&lastgds
.endc
.end`);
    const output = result.control!.output.map(line => line.split(' ').slice(1).map(Number));
    near(output[0][0], cases[0][5]);
    expect(output[0][1]).toEqual(output[0][0]);
    near(output[0][2], cases[0][6]);
    near(output[1][0], cases[0][5]);
    near(output[1][1], cases[0][6]);
  });

  it('rejects transient saved derivatives', async () => {
    await expect(simulate(`MES unsupported MIT
Vd d 0 2
Vg g 0 -0.5
Z1 d g 0 MOD
.model MOD NMF
.save @z1[gm]
.tran 1n 2n
.end`)).rejects.toThrow(/Unsupported saved device vector/i);
  });
});
