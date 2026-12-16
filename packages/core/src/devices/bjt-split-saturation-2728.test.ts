import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
const oracle = JSON.parse(readFileSync(new URL('./bjt-split-saturation-2728-oracle.json', import.meta.url), 'utf8')) as
  [string, number, number, number, number, number, number, number, number][];

// Self-authored decks: MIT. ngspice-47 (BSD-3-Clause), bjttemp.c and bjtload.c:
// https://github.com/ngspice/ngspice/tree/ngspice-47/src/spicelib/devices/bjt
// Generated with ngspice -b, .control op, set numdgt=15, print i(VC) i(VB) i(VE).
const models = ['', 'IBE=2e-14', 'IBC=7e-14', 'IBE=2e-14 IBC=7e-14',
  'IBE=0 IBC=7e-14', 'IBE=2e-14 IBC=0', 'IBE=0 IBC=0'];
const biases = [[1, 0.6], [0.1, 0.6], [-0.2, -0.1]];


describe('BJT split saturation currents #2728', () => {
  it.each(['NPN', 'PNP'])('matches oracle points through a %s DC sweep', async polarity => {
    const sign = polarity === 'NPN' ? 1 : -1;
    const result = await simulate(`split sweep
VC c 0 ${sign * 0.1}
VB b 0 ${sign * 0.6}
VE e 0 0
Q1 c b e qm 2 M=3
.model qm ${polarity} IS=1e-14 NF=1.1 NR=1.2 BF=100 BR=2 IBE=2e-14 IBC=7e-14
.temp 27
.dc VC ${sign * 0.1} ${sign} ${sign * 0.9}
.end`);
    // Identical .dc decks executed with ngspice-47, currents VC, VB, VE in A.
    const reference = polarity === 'NPN'
      ? [[-1.66672096575513e-4, -3.81086199974636e-6, 1.704829582752594e-4],
        [-1.72917163931306e-4, -1.72917198114881e-6, 1.746463329124543e-4]]
      : [[1.666720962755135e-4, 3.810863799746372e-6, -1.70482958275259e-4],
        [1.729171609313058e-4, 1.729173781148815e-6, -1.74646332912454e-4]];
    for (const [index, row] of reference.entries()) {
      for (const [j, source] of ['VC', 'VB', 'VE'].entries()) {
        expect(Math.abs(result.dcSweep!.current(source)[index] - row[j])).toBeLessThanOrEqual(Math.abs(row[j]) * 1e-6);
      }
    }
  });
  it('uses the split B-E current for transient diffusion charge', async () => {
    const deck = (model: string) => `split transient
VC c 0 1
VB b 0 PULSE(0.5 0.6 1n 0.1n 0.1n 3n 8n)
Q1 c b 0 qm
.model qm NPN ${model} BF=100 TF=1n CJE=1p
.tran 0.1n 6n
.end`;
    const split = await simulate(deck('IS=1e-14 IBE=2e-14 IBC=2e-14'));
    const same = await simulate(deck('IS=2e-14'));
    const original = await simulate(deck('IS=1e-14'));
    const a = split.transient!.current('VB');
    const b = same.transient!.current('VB');
    expect(Array.from(split.transient!.time)).toEqual(Array.from(same.transient!.time));
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(original.transient!.current('VB')));
  });
  it.each(oracle)('matches ngspice %s %i model %i bias %i', async (polarity, temp, model, bias, ic, ib, ie, area, m) => {
    const sign = polarity === 'NPN' ? 1 : -1;
    const [vc, vb] = biases[bias];
    const deck = `split saturation oracle
VC c 0 ${sign * vc}
VB b 0 ${sign * vb}
VE e 0 0
Q1 c b e qm ${area} M=${m}
.model qm ${polarity} IS=1e-14 NF=1.1 NR=1.2 BF=100 BR=2 ${models[model]}
.temp ${temp}
.op
.end`;
    const result = await simulate(deck);
    const currents = ['VC', 'VB', 'VE'].map(source => result.dc!.current(source));
    for (const [actual, reference] of currents.map((v, i) => [v, [ic, ib, ie][i]])) {
      expect(Math.abs(actual - reference)).toBeLessThanOrEqual(Math.abs(reference) > 1e-12 ? Math.abs(reference) * 1e-6 : 1e-12);
    }
    expect(Math.abs(currents[0] + currents[1] + currents[2])).toBeLessThanOrEqual(1e-10);
  });
  it.each(['NPN', 'PNP'])('accepts unequal IBE and IBC on a public %s model', async polarity => {
    const sign = polarity === 'NPN' ? 1 : -1;
    const result = await simulate(`split saturation
VC c 0 ${sign}
VB b 0 ${sign * 0.6}
Q1 c b 0 qm
.model qm ${polarity} IS=1e-14 IBE=2e-14 IBC=7e-14
.op
.end`);
    expect(Number.isFinite(result.dc!.current('VC'))).toBe(true);
    expect(Number.isFinite(result.dc!.current('VB'))).toBe(true);
  });
});
