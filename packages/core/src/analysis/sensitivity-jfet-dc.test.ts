import { describe, expect, it, vi } from 'vitest';
import { JFET } from '../devices/jfet.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions, type SensitivityAnalysis } from '../types.js';
import { solveDCOperatingPoint } from './dc.js';
import { solveSensitivity } from './sensitivity.js';

// Self-authored decks, MIT. ngspice-47 -b, set numdgt=15, sens v(out),
// print j1:vt0 j1:beta j2:vt0 j2:beta. Relative tolerance 1%, absolute floor 1e-8.
const references = [
  [0.5, 27, [0.9970039298265148, -1039.53360661539, 0.3101790003802625, -323.410455439695]],
  [0.5, 65, [0.9968369439835051, -1039.39268371050, 0.3101270492409776, -323.366612591491]],
  [1.0, 27, [7.222146855173611, -3611.06981753272, 2.24689013259288, -1123.44394233584]],
  [1.0, 65, [7.222117713572579, -3611.05524575292, 2.246881066356877, -1123.43940959142]],
] as const;

function paired(kind: 'njf' | 'pjf', bias: number, temp: number, analysis = '.sens v(out)'): string {
  const sign = kind === 'njf' ? 1 : -1;
  return `JFET paired sensitivity
Vdd supply 0 ${10 * sign}
Vg gate 0 ${-bias * sign}
R1 supply out 2k
J1 out gate 0 test area=1.5 m=1.2 temp=${temp}
J2 out gate 0 test area=.7 m=.8 dtemp=10
.model test ${kind}(beta=1m vto=-2 lambda=.01 is=1e-9)
.temp 27
.options reltol=1e-12 abstol=1e-18 vntol=1e-12
${analysis}
.end`;
}

describe('JFET DC sensitivity', () => {
  it('matches ngspice at a cutoff just inside the original VTO perturbation', async () => {
    // ngspice-47: j1:vt0 = 0 on this identical deck.
    const deck = `JFET cutoff sensitivity
Vg gate 0 -2.001
Vdd supply 0 5
R1 supply out 1k
J1 out gate 0 test
.model test njf(beta=1m vto=-2)
.options reltol=1e-12 abstol=1e-18 vntol=1e-12
.sens v(out)
.end`;
    const entry = (await simulate(deck)).sensitivity!.entries.find(e => e.device === 'J1' && e.parameter === 'jfet:vto');
    expect(entry).toBeDefined();
    expect(Math.abs(entry!.dc!)).toBeLessThanOrEqual(1e-8);
  });

  it('matches paired per-instance ngspice derivatives at both polarities and bias points', async () => {
    const errors: Record<'vto' | 'beta', number[]> = { vto: [], beta: [] };
    for (const kind of ['njf', 'pjf'] as const) {
      for (const [bias, temp, reference] of references) {
        const entries = (await simulate(paired(kind, bias, temp))).sensitivity!.entries
          .filter(entry => /^J[12]$/.test(entry.device));
        expect(entries.map(entry => `${entry.device}:${entry.parameter}`))
          .toEqual(['J1:jfet:vto', 'J1:jfet:beta', 'J2:jfet:vto', 'J2:jfet:beta']);
        for (const [index, entry] of entries.entries()) {
          const expected = reference[index] * (kind === 'njf' ? 1 : -1);
          expect(Number.isFinite(entry.dc)).toBe(true);
          expect(Math.sign(entry.dc!)).toBe(Math.sign(expected));
          errors[index % 2 === 0 ? 'vto' : 'beta'].push(Math.abs((entry.dc! - expected) / expected));
          expect(Math.abs(entry.dc! - expected)).toBeLessThanOrEqual(Math.max(1e-8, Math.abs(expected) * 0.01));
        }
      }
    }
    for (const [parameter, values] of Object.entries(errors)) {
      console.log(`JFET ${parameter} matched=${values.length} max-relative=${Math.max(...values)} rms-relative=${Math.sqrt(values.reduce((s, e) => s + e * e, 0) / values.length)}`);
    }
  });

  it('matches centered OP differences for each independently perturbed instance', async () => {
    const original = paired('njf', 1, 65);
    const entries = (await simulate(original)).sensitivity!.entries.filter(e => /^J[12]$/.test(e.device));
    for (const entry of entries) {
      const key = entry.parameter === 'jfet:vto' ? 'vto' : 'beta';
      const step = key === 'vto' ? 0.0004 : 0.0000002;
      const nominal = key === 'vto' ? -2 : 0.001;
      const voltage = async (value: number) => {
        let input = original.replace(`${entry.device} out gate 0 test `, `${entry.device} out gate 0 changed `);
        input = input.replace('.temp 27', `.model changed njf(beta=${key === 'beta' ? value : 0.001} vto=${key === 'vto' ? value : -2} lambda=.01 is=1e-9)\n.temp 27`);
        return (await simulate(input.replace('.sens v(out)', '.op'))).dc!.voltage('out');
      };
      const finite = ((await voltage(nominal + step)) - (await voltage(nominal - step))) / (2 * step);
      expect(Math.abs((entry.dc! - finite) / finite)).toBeLessThan(1e-5);
    }
  });

  it('restores instance identity and DC operating point, including failed solves', () => {
    const compiled = parse(paired('pjf', 1, 65)).compile();
    const originals = compiled.devices.filter((device): device is JFET => device instanceof JFET);
    const options = resolveOptions({ reltol: 1e-12, abstol: 1e-18, vntol: 1e-12 });
    const analysis = compiled.analyses.find(a => a.type === 'sens') as SensitivityAnalysis;
    const before = solveDCOperatingPoint(compiled, options).result.voltage('out');
    for (const device of originals) {
      const rebuilt = device.withSensitivityParameter('BETA', 0.001);
      expect(rebuilt.params).toEqual(device.params);
      expect(rebuilt.noiseOperatingPoint(new Float64Array(compiled.nodeCount), 1e-12))
        .toEqual(device.noiseOperatingPoint(new Float64Array(compiled.nodeCount), 1e-12));
    }
    const first = solveSensitivity(compiled, analysis, options);
    expect(solveSensitivity(compiled, analysis, options)).toEqual(first);
    for (const device of originals) expect(compiled.devices).toContain(device);
    expect(solveDCOperatingPoint(compiled, options).result.voltage('out')).toBeCloseTo(before, 10);
    const rebuild = originals[0].withSensitivityParameter.bind(originals[0]);
    const spy = vi.spyOn(originals[0], 'withSensitivityParameter').mockImplementation((key, value) => {
      const copy = rebuild(key, value);
      copy.stamp = () => { throw new Error('injected solve failure'); };
      return copy;
    });
    expect(() => solveSensitivity(compiled, analysis, options)).toThrow('injected solve failure');
    spy.mockRestore();
    for (const device of originals) expect(compiled.devices).toContain(device);
    expect(solveDCOperatingPoint(compiled, options).result.voltage('out')).toBeCloseTo(before, 10);
  });

  it('leaves ordinary OP and DC sweep outputs unchanged', async () => {
    const analyses = '.op\n.dc Vg -1 -.5 .25';
    const plain = await simulate(paired('njf', 1, 65, analyses));
    const withSensitivity = await simulate(paired('njf', 1, 65, `.sens v(out)\n${analyses}`));
    expect(withSensitivity.dc!.voltage('out')).toBeCloseTo(plain.dc!.voltage('out'), 10);
    expect([...withSensitivity.dcSweep!.voltage('out')]).toEqual([...plain.dcSweep!.voltage('out')]);
  });

  it.each(['level=2', 'rd=10', 'rs=10', 'b=.5', 'tcv=.001', 'bex=-1'])('guards unsupported %s', async model => {
    await expect(simulate(paired('njf', 1, 27).replace('lambda=.01', `lambda=.01 ${model}`)))
      .rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });
});
