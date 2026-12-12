import { describe, expect, it } from 'vitest';
import { Diode } from '../devices/diode.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions, type SensitivityAnalysis } from '../types.js';
import { solveDCOperatingPoint } from './dc.js';
import { solveSensitivity } from './sensitivity.js';

// Self-authored decks, MIT license. ngspice-47 -b, set numdgt=15, sens/print all.
// ngspice sensitivity perturbation and diode model vector registration:
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/analysis/cktsens.c#L571-L630
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/dio/dio.c#L48-L62
// The charge path is gated to transient/AC modes in dioload.c:
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/dio/dioload.c#L529-L573
// A 1e-12 absolute derivative floor handles near-zero finite-difference roundoff.
const cases = [
  [0.8, 27, '', [-2.30096765155621e12, 0.4392653850669946, -2.30090222274326e9, 0.000439252232779398]],
  [1, 70, '', [-3.18744869829053e12, 0.6419407301601405, -3.18740217325437e9, 0.0006419307740086773]],
  [1.2, 27, 'area=2 m=3', [-2.91943560903056e12, 0.5553285299319073, -2.91935240091663e9, 0.0005553115924336631]],
] as const;

function deck(bias: number, temp: number, instance: string, dynamic: boolean, output = 'v(out)'): string {
  return `Diode dynamic oracle
Vbias in 0 ${bias}
R1 in out 1k
D1 out 0 junction ${instance}
.model junction d(is=1e-14 n=1.2 ${dynamic ? 'cjo=2e-12 vj=0.8 m=0.4 fc=0.5 tt=1e-9' : ''})
.temp ${temp}
.options reltol=1e-12 abstol=1e-18 vntol=1e-12
.sens ${output}
.end`;
}

describe('dynamic diode model DC sensitivity', () => {
  it.each(cases)('matches ngspice and the static control at %s V, %s C', async (bias, temp, instance, expected) => {
    for (const [j, output] of ['v(out)', 'i(vbias)'].entries()) {
      const dynamic = await simulate(deck(bias, temp, instance, true, output));
      const control = await simulate(deck(bias, temp, instance, false, output));
      const entries = dynamic.sensitivity!.entries.filter(e => e.device === 'D1');
      const controls = control.sensitivity!.entries.filter(e => e.device === 'D1');
      expect(entries.map(e => e.parameter)).toEqual(['diode:is', 'diode:n']);
      for (let i = 0; i < 2; i++) {
        expect(Number.isFinite(entries[i].dc)).toBe(true);
        expect(Math.abs(entries[i].dc! - expected[2 * j + i])).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected[2 * j + i]) * 0.01));
        expect(Math.abs(entries[i].dc! - controls[i].dc!)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(controls[i].dc!) * 1e-9));
      }
      const op = await simulate(deck(bias, temp, instance, true).replace('.sens v(out)', '.op'));
      const staticOp = await simulate(deck(bias, temp, instance, false).replace('.sens v(out)', '.op'));
      expect(op.dc!.voltage('out')).toBeCloseTo(staticOp.dc!.voltage('out'), 12);
      expect(op.dc!.current('Vbias')).toBeCloseTo(staticOp.dc!.current('Vbias'), 12);
    }
  });

  it('retains charge parameters when reconstructed and restores shared instances across analyses', () => {
    const input = deck(1, 70, 'area=2 m=3', true).replace('D1 out 0 junction area=2 m=3', 'D1 out 0 junction area=2 m=3\nD2 out 0 junction');
    const compiled = parse(input).compile();
    const originals = compiled.devices.filter(d => d instanceof Diode) as Diode[];
    const options = resolveOptions({ reltol: 1e-12, abstol: 1e-18, vntol: 1e-12 });
    const analysis = compiled.analyses.find(a => a.type === 'sens') as SensitivityAnalysis;
    const before = solveDCOperatingPoint(compiled, options).result.voltage('out');
    const copy = originals[0].withSensitivityParameter('IS', 1.001e-14);
    expect(copy.params.CJ0).toBeGreaterThan(0);
    expect(copy.params.CJ0).toBe(originals[0].params.CJ0);
    expect(copy.params.TT).toBe(originals[0].params.TT);
    const first = solveSensitivity(compiled, analysis, options);
    expect(solveSensitivity(compiled, analysis, options)).toEqual(first);
    for (const original of originals) expect(compiled.devices).toContain(original);
    expect(solveDCOperatingPoint(compiled, options).result.voltage('out')).toBeCloseTo(before, 12);
  });

  it.each(['cjo=-1p', 'cjo=1e999', 'tt=-1n', 'tt=1e999', 'vj=0', 'vj=1e999', 'm=-0.1', 'm=1', 'fc=-0.1', 'fc=1'])('rejects invalid charge parameter %s', async field => {
    const input = deck(1, 27, '', false).replace('n=1.2', `n=1.2 ${field}`);
    await expect(simulate(input)).rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });
});
