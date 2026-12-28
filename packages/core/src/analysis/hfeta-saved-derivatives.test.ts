import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT deck, ngspice-47 reference, independently repeated.
const deck = `HFETA derivatives MIT
Vd d 0 2
Vg g 0 0
Z1 d g 0 h L=1u W=10u
.model h NHFET (LEVEL=5 RD=60 RS=60 M=2.57 LAMBDA=0.17 VS=1.5e5 MU=0.385 VT0=0.3 ETA=1.32 SIGMA0=0.04 VSIGMA=0.1 VSIGMAT=0.3 JS1S=1e-12 JS1D=1e-12 NMAX=6e15)
.save @Z1[GM] @z1[gds]
.op
.end`;

describe('HFETA saved derivatives', () => {
  it.each([
    [-0.5, 0, 1, 10, 27, 4.875025728751796e-8, 2.204534614336877e-9],
    [2, -0.4, 1, 10, 27, 2.473582414229641e-12, 1.09581728192727e-13],
    [2, 0.1, 2, 20, 27, 7.72732962351163e-6, 3.408324617380118e-7],
    [2, 0.1, 1, 10, 80, 1.561846039199104e-5, 7.00403168168924e-7],
  ])('matches native vd=%s vg=%s L=%s W=%s temp=%s', async (vd, vg, l, w, temp, gm, gds) => {
    const text = deck.replace('Vd d 0 2\n', `Vd d 0 ${vd}\n`)
      .replace('Vg g 0 0\n', `Vg g 0 ${vg}\n`)
      .replace('L=1u W=10u', `L=${l}u W=${w}u`).replace('.op', `.temp ${temp}\n.op`);
    const result = await simulate(text);
    for (const [key, expected] of [['gm', gm], ['gds', gds]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      expect(Number.isFinite(actual)).toBe(true);
      expect(Math.abs(actual - expected), `${key}: ${actual} vs ${expected}`)
        .toBeLessThanOrEqual(Math.abs(expected) > 1e-10 ? Math.abs(expected) * 1e-4 : 1e-12);
    }
  });
  it('saves operating-point derivatives', async () => {
    const result = await simulate(deck);
    for (const [key, expected] of [['gm', 3.660933906348936e-7], ['gds', 1.617898137257456e-8]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      expect(Math.abs(actual - expected), `${key}: ${actual} vs ${expected}`).toBeLessThanOrEqual(expected * 1e-4);
    }
  });

  it('saves DC vectors aligned to the sweep without changing other outputs', async () => {
    const sweep = deck.replace('.save @Z1[GM] @z1[gds]', '.save all @z1[id] @z1[ig] @z1[is] SAVES')
      .replace('.op', '.dc Vg 0 0.1 0.05');
    const saved = (await simulate(sweep.replace('SAVES', '@Z1[GM] @z1[gds]'))).dcSweep!;
    const plain = (await simulate(sweep.replace('SAVES', ''))).dcSweep!;
    expect(Array.from(saved.sweepValues)).toEqual([0, 0.05, 0.1]);
    for (const [key, values] of [
      ['gm', [3.660933906348936e-7, 1.668084000672146e-6, 7.659241193457824e-6]],
      ['gds', [1.617898137257456e-8, 7.365249427275435e-8, 3.378550153169491e-7]],
    ] as const) {
      values.forEach((expected, i) => {
        const actual = saved.deviceVectors.get(`@z1[${key}]`)![i];
        expect(Math.abs(actual - expected), `${key}[${i}]: ${actual} vs ${expected}`).toBeLessThanOrEqual(expected * 1e-4);
      });
      expect(plain.deviceVectors.has(`@z1[${key}]`)).toBe(false);
    }
    expect(saved.voltages).toEqual(plain.voltages);
    expect(saved.currents).toEqual(plain.currents);
    for (const key of ['id', 'ig', 'is']) expect(saved.deviceVectors.get(`@z1[${key}]`)).toEqual(plain.deviceVectors.get(`@z1[${key}]`));
  });

  it('supports repeated control operating-point reads', async () => {
    const control = deck.replace('.save @Z1[GM] @z1[gds]\n.op', () => `.control
op
let first = @Z1[GM]
let second = @z1[gm]
let output = @z1[gds]
echo op $&first $&second $&output
.endc`);
    const result = await simulate(control);
    const values = result.control!.output[0].split(' ').slice(1).map(Number);
    expect(values[0]).toBe(values[1]);
    expect(Math.abs(values[0] - 3.660933906348936e-7)).toBeLessThanOrEqual(3.660933906348936e-11);
    expect(Math.abs(values[2] - 1.617898137257456e-8)).toBeLessThanOrEqual(1.617898137257456e-12);
  });

  it('matches the high gate operating point', async () => {
    const result = await simulate(deck.replace('Vg g 0 0\n', 'Vg g 0 0.5\n'));
    for (const [key, expected] of [['gm', 2.055493727996454e-3], ['gds', 1.153828892971780e-4]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      expect(Math.abs(actual - expected), `${key}: ${actual} vs ${expected}`).toBeLessThanOrEqual(expected * 1e-4);
    }
  });

  it('matches the native reverse-bias derivative sign and magnitude', async () => {
    const result = await simulate(deck.replace('Vd d 0 2\n', 'Vd d 0 -0.5\n').replace('Vg g 0 0\n', 'Vg g 0 0.4\n'));
    for (const [key, expected] of [['gm', 1.074878962863816e-3], ['gds', 5.331233912151118e-5]] as const) {
      const actual = result.dc!.deviceVectors.get(`@z1[${key}]`)![0];
      expect(Math.abs(actual - expected), `${key}: ${actual} vs ${expected}`).toBeLessThanOrEqual(expected * 1e-4);
    }
  });

  it('retains the saved control sweep vectors', async () => {
    const control = deck.replace('.save @Z1[GM] @z1[gds]\n.op', () => `.control
save all @Z1[GM] @z1[gds]
dc Vg 0 0.1 0.05
let copy = @z1[gm]
let residual = vecmax(abs(copy - @z1[gm]))
echo residual $&residual
.endc`);
    const result = await simulate(control);
    expect(result.control!.output).toEqual(['residual 0']);
    const sweep = result.control!.runs[0].result.dcSweep!;
    expect(Array.from(sweep.sweepValues)).toEqual([0, 0.05, 0.1]);
    for (const [key, values] of [
      ['gm', [3.660933906348936e-7, 1.668084000672146e-6, 7.659241193457824e-6]],
      ['gds', [1.617898137257456e-8, 7.365249427275435e-8, 3.378550153169491e-7]],
    ] as const) {
      values.forEach((expected, i) => {
        const actual = sweep.deviceVectors.get(`@z1[${key}]`)![i];
        expect(Math.abs(actual - expected), `${key}[${i}]: ${actual} vs ${expected}`).toBeLessThanOrEqual(expected * 1e-4);
      });
    }
  });

  it('does not expose derivatives in transient analysis', async () => {
    await expect(simulate(deck.replace('.op', '.tran 1n 2n'))).rejects.toThrow(/Unsupported saved device vector/i);
  });

  it('does not broaden unsupported HFET models', async () => {
    await expect(simulate(deck.replace('NHFET (LEVEL=5', 'PHFET (LEVEL=5'))).rejects.toThrow();
    await expect(simulate(deck.replace('LEVEL=5', 'LEVEL=6'))).rejects.toThrow();
  });
});
