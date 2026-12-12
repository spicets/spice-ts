import { describe, expect, it, vi } from 'vitest';
import { Diode } from '../devices/diode.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions, type SensitivityAnalysis } from '../types.js';
import { solveDCOperatingPoint } from './dc.js';
import { solveSensitivity } from './sensitivity.js';

// Self-authored identical decks, MIT licensed. Captured with ngspice-47 -b,
// .control / set numdgt=15 / sens <output> / print all. ngspice perturbs
// each instance stamp by 1e-6 (cktsens.c, pinned source below); spice-ts uses
// 1e-3 to avoid solver roundoff, so comparisons allow 1% and an absolute 1e-12
// derivative floor for unresolved near-zero outputs.
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/analysis/cktsens.c#L571-L630
const cases = [
  ['', false, [-2768328332182.29, 0.5528829172533416]],
  ['area=2', false, [-2789416180813.59, 0.5426681687434244]],
  ['m=3', false, [-2800628237130.63, 0.5363278418682741]],
  ['temp=55', false, [-3041410915853.57, 0.6108530014239912]],
  ['dtemp=20', false, [-2963457973300.14, 0.5942830807048842]],
  ['area=2 m=3 temp=55 dtemp=10', false, [-3092031046485.22, 0.5792795574428389]],
  ['area=2', true, [-1867085490159.55, 0.3575518944682604, -933542745079.776, 0.1787759472341302]],
] as const;

function deck(instance: string, pair: boolean, output = 'v(out)'): string {
  return `Diode instance oracle
Vbias in 0 1
R1 in out 1k
D1 out 0 junction ${instance}
${pair ? 'D2 out 0 junction area=0.5 m=2\n' : ''}.model junction d(is=1e-14 n=1.2)
.temp 27
.options reltol=1e-12 abstol=1e-18 vntol=1e-12
.sens ${output}
.end`;
}

describe('diode instance DC sensitivity', () => {
  it.each(cases)('matches ngspice for %s (pair=%s)', async (instance, pair, expected) => {
    for (const [output, scale] of [['v(out)', 1], ['i(vbias)', 0.001]] as const) {
      const entries = (await simulate(deck(instance, pair, output))).sensitivity!.entries
        .filter(entry => /^D[12]$/.test(entry.device));
      expect(entries.map(entry => `${entry.device}:${entry.parameter}`)).toEqual(
        pair ? ['D1:diode:is', 'D1:diode:n', 'D2:diode:is', 'D2:diode:n'] : ['D1:diode:is', 'D1:diode:n'],
      );
      for (let i = 0; i < expected.length; i++) {
        expect(Number.isFinite(entries[i].dc)).toBe(true);
        expect(Math.abs(entries[i].dc! - expected[i] * scale))
          .toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected[i] * scale) * 0.01));
      }
    }
  });

  it('restores scaled temperature-set instances and repeats without state leaks', () => {
    const compiled = parse(deck('area=2 m=3 dtemp=20', true)).compile();
    const originals = compiled.devices.filter(device => device instanceof Diode);
    const options = resolveOptions({ reltol: 1e-12, abstol: 1e-18, vntol: 1e-12 });
    const analysis = compiled.analyses.find(a => a.type === 'sens') as SensitivityAnalysis;
    const before = solveDCOperatingPoint(compiled, options).result.voltage('out');
    const first = solveSensitivity(compiled, analysis, options);
    expect(solveSensitivity(compiled, analysis, options)).toEqual(first);
    for (const device of originals) expect(compiled.devices).toContain(device);
    expect(solveDCOperatingPoint(compiled, options).result.voltage('out')).toBeCloseTo(before, 10);
    const original = originals[0] as Diode;
    const rebuild = original.withSensitivityParameter.bind(original);
    const spy = vi.spyOn(original, 'withSensitivityParameter').mockImplementation((key, value) => {
      const copy = rebuild(key, value);
      copy.stamp = () => { throw new Error('injected solve failure'); };
      return copy;
    });
    expect(() => solveSensitivity(compiled, analysis, options)).toThrow('injected solve failure');
    spy.mockRestore();
    for (const device of originals) expect(compiled.devices).toContain(device);
    expect(solveDCOperatingPoint(compiled, options).result.voltage('out')).toBeCloseTo(before, 10);
  });

  it.each(['pj=1', 'thermal'])('rejects unsupported instance extension %s', async instance => {
    await expect(simulate(deck(instance, false))).rejects.toThrow(/\.sens does not support.*D1/i);
  });
  it.each(['area=1e999', 'm=1e999', 'temp=1e999', 'dtemp=1e999'])(
    'rejects nonfinite instance %s with a structured error', async instance => {
      await expect(simulate(deck(instance, false))).rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
    },
  );
  it.each(['area=-1', 'm=0'])('retains the structured parse error for %s', async instance => {
    await expect(simulate(deck(instance, false))).rejects.toMatchObject({ code: 'PARSE_ERROR' });
  });
  it('uses the same default and explicit nominal circuit temperatures', async () => {
    const input = deck('dtemp=20', false);
    expect((await simulate(input.replace('.temp 27\n', ''))).sensitivity)
      .toEqual((await simulate(input)).sensitivity);
  });
});
