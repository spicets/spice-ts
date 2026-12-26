import { expect, it } from 'vitest';
import { simulate } from './simulate.js';

// Self-authored MIT decks, ngspice-47 a80f6e3e95d51534905b1f23410a951802666656.
// ngspice MESask reports polarity-normalized cd/cg; branch currents are physical.
const rows = [
  ['normal', 'PMF', -2, 0.5, 2, 3, 0.00474827586959896634, -9.059994372890581e-12, 0.005348632580261596, 0.00004655172413793105],
  ['linear', 'PMF', -0.3, 0.5, 1, 1, 0.0007595131042582757, -1.3199976848824644e-12, 0.0008555434958382881, 0.0019997379310344827],
  ['cutoff', 'PMF', -1, 3, 1, 1, 4.009999996365592e-12, -7.019999987750701e-12, 0, 0],
  ['reverse', 'PMF', 0.3, 0.5, 1, 1, -0.001029781402387432, -7.199690639239212e-13, -0.0009435947917018049, 0.0036549277787147915],
  ['mirror-n', 'NMF', 2, -0.5, 2, 3, 0.00474827586959896634, -9.059994372890581e-12, 0.005348632580261596, 0.00004655172413793105],
] as const;
const sweep = [
  [1.52999441755018114e-12, -3.0599888351003623e-12, 0, 0.00931034482758621],
  [0.004527586211426553, -6.0599942107927815e-12, 0.005100039635354737, 0.0010896551724137937],
  [0.00474827586959896634, -9.059994372890581e-12, 0.005348632580261596, 0.00004655172413793105],
] as const;
const keys = ['cd', 'cg', 'gm', 'gds'] as const;
const deck = (model: string, vd: number, vg: number, area: number, m: number, analysis: string) => `PMF authored MIT
Vd d 0 ${vd}
Vg g 0 ${vg}
Vs s 0 0
Z1 d g s MOD ${area} M=${m}
.model MOD ${model}(VTO=-2 BETA=1m LAMBDA=0.01)
.save @z1[cd] @z1[cg] @z1[is] @z1[gm] @z1[gds]
${analysis}
.end`;

const absoluteErrors: number[] = [];
function near(actual: number, expected: number, relative: number): void {
  expect(Number.isFinite(actual)).toBe(true);
  if (Math.abs(expected) <= 1e-10) absoluteErrors.push(Math.abs(actual - expected));
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(
    Math.abs(expected) > 1e-10 ? relative * Math.abs(expected) : 1e-12,
  );
}

it('matches ngspice-47 OP in both polarities and channel regimes', async () => {
  const errors: number[] = [];
  for (const [, model, vd, vg, area, m, cd, cg, gm, gds] of rows) {
    const result = (await simulate(deck(model, vd, vg, area, m, '.op'))).dc!;
    const refs = [cd, cg, gm, gds];
    keys.forEach((key, index) => {
      const value = result.deviceVectors.get(`@z1[${key}]`)![0];
      near(value, refs[index], index < 2 ? 1e-5 : 1e-6);
      if (Math.abs(refs[index]) > 1e-10) errors.push(Math.abs((value - refs[index]) / refs[index]));
    });
    const sign = model === 'PMF' ? 1 : -1;
    near(result.current('vd'), sign * cd, 1e-5);
    near(result.current('vg'), sign * cg, 1e-5);
    near(result.current('vs'), -sign * (cd + cg), 1e-5);
    near(result.current('vd') + result.current('vg') + result.current('vs'), 0, 1e-5);
  }
  console.info(`OP relative matched=${errors.length} max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((a, x) => a + x * x, 0) / errors.length)}`);
  console.info(`OP absolute matched=${absoluteErrors.length} max=${Math.max(...absoluteErrors)} rms=${Math.sqrt(absoluteErrors.reduce((a, x) => a + x * x, 0) / absoluteErrors.length)}`);
  absoluteErrors.length = 0;
});

it('matches saved native currents and derivatives at each DC sweep point', async () => {
  const result = (await simulate(deck('PMF', 0, 0.5, 2, 3, '.dc Vd 0 -2 -1'))).dcSweep!;
  expect(result.sweepValues).toHaveLength(3);
  const errors: number[] = [];
  sweep.forEach((refs, i) => {
    keys.forEach((key, j) => {
      const value = result.deviceVectors.get(`@z1[${key}]`)![i];
      near(value, refs[j], j < 2 ? 1e-5 : 1e-6);
      if (Math.abs(refs[j]) > 1e-10) errors.push(Math.abs((value - refs[j]) / refs[j]));
    });
    near(result.current('vd')[i], refs[0], 1e-5);
    near(result.current('vg')[i], refs[1], 1e-5);
    near(result.current('vs')[i], -refs[0] - refs[1], 1e-5);
    near(result.current('vd')[i] + result.current('vg')[i] + result.current('vs')[i], 0, 1e-5);
  });
  console.info(`DC relative matched=${errors.length} max=${Math.max(...errors)} rms=${Math.sqrt(errors.reduce((a, x) => a + x * x, 0) / errors.length)}`);
  console.info(`DC absolute matched=${absoluteErrors.length} max=${Math.max(...absoluteErrors)} rms=${Math.sqrt(absoluteErrors.reduce((a, x) => a + x * x, 0) / absoluteErrors.length)}`);
  absoluteErrors.length = 0;
});

it.each([
  ['transient', '.tran 1n 10n'],
  ['AC', '.ac lin 2 1 10'],
  ['noise', '.noise v(d) Vd dec 1 1 10'],
  ['sensitivity', '.sens v(d)'],
  ['initial conditions', '.ic v(d)=-1\n.op'],
  ['temperature sweep', '.dc TEMP 20 30 5'],
  ['nested temperature sweep', '.dc Vd 0 -1 -1 TEMP 20 30 5'],
])('rejects unsupported PMF %s', async (_label, analysis) => {
  await expect(simulate(deck('PMF', -2, 0.5, 1, 1, analysis)))
    .rejects.toThrow(/PMF.*(unsupported|supports only)/i);
});

it.each([
  ['transient', 'tran 1n 10n'],
  ['AC', 'ac lin 2 1 10'],
  ['noise', 'noise v(d) Vd dec 1 1 10'],
  ['sensitivity', 'sens v(d)'],
])('rejects control-script PMF %s', async (_label, analysis) => {
  const text = deck('PMF', -2, 0.5, 1, 1, `.control\n${analysis}\n.endc`);
  await expect(simulate(text)).rejects.toThrow(/PMF.*(unsupported|supports only)/i);
});

it('rejects PMF instance initial conditions', async () => {
  await expect(simulate(deck('PMF', -2, 0.5, 1, 1, '.op').replace('M=1', 'M=1 IC=-1,0')))
    .rejects.toThrow(/unsupported.*(IC|token)/i);
});
