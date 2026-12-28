import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT netlists. Reference values from ngspice-47, each run twice.
const cases = [
  ['NJF', 2, -0.5, 2, 3, 27, 0.01836, 0.000135],
  ['NJF', -0.5, -0.5, 2, 3, 27, -0.00603, 0.024225],
  ['NJF', 0.2, -1, 1, 1, 27, 0.0004008, 0.0016068],
  ['NJF', 2, -3, 1, 1, 27, 0, 0],
  ['PJF', -2, 0.5, 2, 3, 27, 0.01836, 0.000135],
  ['PJF', 0.5, 0.5, 2, 3, 27, -0.00603, 0.024225],
  ['PJF', -0.2, 1, 1, 1, 27, 0.0004008, 0.0016068],
  ['PJF', -2, 3, 1, 1, 27, 0, 0],
  ['NJF', 2, -0.5, 2, 3, 80, 0.0150532088121195, 0.0001067744762310633],
  ['PJF', -2, 0.5, 2, 3, 80, 0.0150532088121195, 0.0001067744762310633],
] as const;

function near(actual: number, expected: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) > 1e-10 ? 1e-6 * Math.abs(expected) : 1e-12);
}

describe('JFET saved derivatives', () => {
  it.each(cases)('matches ngspice %s vd=%s vg=%s area=%s m=%s temp=%s', async (type, vd, vg, area, m, temp, gm, gds) => {
    const result = await simulate(`JFET derivatives MIT
Vd d 0 ${vd}
Vg g 0 ${vg}
J1 d g 0 JM area=${area} m=${m}
.model JM ${type}(VTO=-2 BETA=1m LAMBDA=0.01 BEX=-1 VTOTC=0.001)
.temp ${temp}
.save @J1[GM] @j1[gds]
.op
.end`);
    near(result.dc!.deviceVectors.get('@j1[gm]')![0], gm);
    near(result.dc!.deviceVectors.get('@j1[gds]')![0], gds);
  });

  it('saves aligned sweep values without changing other outputs', async () => {
    const deck = `JFET sweep MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM area=2 m=3
.model JM NJF(VTO=-2 BETA=1m LAMBDA=0.01)
.save all @j1[id] @j1[ig] @j1[is] SAVE_DERIVATIVES
.dc Vg -1 -0.5 0.25
.end`;
    const saved = (await simulate(deck.replace('SAVE_DERIVATIVES', '@j1[gm] @j1[gds]'))).dcSweep!;
    const plain = (await simulate(deck.replace('SAVE_DERIVATIVES', ''))).dcSweep!;
    expect(Array.from(saved.sweepValues)).toEqual([-1, -0.75, -0.5]);
    for (const [key, values] of [['gm', [0.01224, 0.0153, 0.01836]], ['gds', [0.00006, 0.00009375, 0.000135]]] as const) {
      values.forEach((value, i) => near(saved.deviceVectors.get(`@j1[${key}]`)![i], value));
      expect(plain.deviceVectors.has(`@j1[${key}]`)).toBe(false);
    }
    expect(saved.voltages).toEqual(plain.voltages);
    expect(saved.currents).toEqual(plain.currents);
    for (const key of ['id', 'ig', 'is']) expect(saved.deviceVectors.get(`@j1[${key}]`)).toEqual(plain.deviceVectors.get(`@j1[${key}]`));
  });

  it('retains derivatives from a control DC sweep', async () => {
    const result = await simulate(`JFET control sweep MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM area=2 m=3
.model JM NJF(VTO=-2 BETA=1m LAMBDA=0.01)
.control
save all @j1[gm] @j1[gds]
dc Vg -1 -0.5 0.25
let copy = @j1[gm]
let residual = vecmax(abs(copy - @j1[gm]))
echo residual $&residual
.endc
.end`);
    expect(result.control!.output).toEqual(['residual 0']);
    const sweep = result.control!.runs[0].result.dcSweep!;
    for (const [key, values] of [['gm', [0.01224, 0.0153, 0.01836]], ['gds', [0.00006, 0.00009375, 0.000135]]] as const) {
      values.forEach((value, i) => near(sweep.deviceVectors.get(`@j1[${key}]`)![i], value));
    }
  });

  it('reads unsaved operating-point and final sweep derivatives repeatedly', async () => {
    const result = await simulate(`JFET live read MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM area=2 m=3
.model JM NJF(VTO=-2 BETA=1m LAMBDA=0.01)
.control
op
let first = @J1[GM]
let second = @j1[gm]
let output = @j1[gds]
echo op $&first $&second $&output
dc Vg -1 -0.5 0.25
let lastgm = @j1[gm]
let lastgds = @j1[gds]
echo dc $&lastgm $&lastgds
.endc
.end`);
    expect(result.control!.output).toEqual(['op 0.01836 0.01836 0.000135', 'dc 0.01836 0.000135']);
  });

  it('accepts saved LEVEL=2 operating-point derivatives', async () => {
    const result = await simulate(`JFET level 2 MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM
.save @j1[gm]
.model JM NJF(level=2)
.op
.end`);
    expect(Number.isFinite(result.dc!.deviceVectors.get('@j1[gm]')![0])).toBe(true);
  });

  it('rejects unsupported saved derivatives', async () => {
    await expect(simulate(`JFET unsupported MIT
Vd d 0 2
Vg g 0 -0.5
J1 d g 0 JM
.save @j1[gm]
.model JM NJF
.tran 1n 2n
.end`)).rejects.toThrow(/Unsupported saved device vector/i);
  });
});
