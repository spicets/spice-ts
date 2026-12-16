import { describe, expect, it, vi } from 'vitest';
import { Diode } from '../devices/diode.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions, type SensitivityAnalysis } from '../types.js';
import { solveDCOperatingPoint } from './dc.js';
import { solveSensitivity } from './sensitivity.js';

// Self-authored circuit, MIT licensed. ngspice-47, numdgt=15, identical decks.
const deck = (bias = 1, temp = 27, analysis = '.sens v(out)') => `Diode DC sensitivity
Vbias in 0 ${bias}
R1 in out 1k
D1 out 0 junction
.model junction d(is=1e-14 n=1.2)
.temp ${temp}
.options reltol=1e-12 abstol=1e-18 vntol=1e-12
${analysis}
.end`;

// ngspice-47 cktsens.c uses a +1e-6 relative parameter perturbation, and
// dio.c declares IS then N. Each model parameter vector is per instance stamp.
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/analysis/cktsens.c#L571-L630
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/dio/dio.c#L48-L62
const oracle = [
  [0.8, 27, -2.30096765155621e12, 0.4392653850669946],
  [0.8, 70, -2.83706560029952e12, 0.5525847096481898],
  [1, 27, -2.76832833218229e12, 0.5528829172533416],
  [1, 70, -3.18744869829053e12, 0.6419407301601405],
  [1.2, 27, -2.89900531944776e12, 0.5920186486180883],
  [1.2, 70, -3.31195389220978e12, 0.6797463379092128],
] as const;

function near(actual: number, expected: number, rel = 0.01): void {
  // Absolute floor 1e-12, for unresolved near-zero outputs only.
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, rel * Math.abs(expected)));
}

describe('diode DC sensitivity', () => {
  it.each(oracle)('matches ngspice at bias %s V and %s C', async (bias, temp, is, n) => {
    for (const [output, scale] of [['v(out)', 1], ['i(Vbias)', 0.001]] as const) {
      const entries = (await simulate(deck(bias, temp, `.sens ${output}`))).sensitivity!.entries
        .filter(entry => entry.device === 'D1');
      expect(entries.map(entry => entry.parameter)).toEqual(['diode:is', 'diode:n']);
      near(entries[0].dc!, is * scale);
      near(entries[1].dc!, n * scale);
    }
  });

  it('agrees in sign and scale with the implicit Shockley-resistor derivatives', async () => {
    const voltage = (await simulate(deck(1, 27, '.op'))).dc!.voltage('out');
    const vt = 8.617333262145e-5 * (27 + 273.15);
    const exp = Math.exp(voltage / (1.2 * vt));
    const denominator = 1 + 1000 * 1e-14 * exp / (1.2 * vt);
    const expectedIS = -1000 * (exp - 1) / denominator;
    const expectedN = 1000 * 1e-14 * exp * voltage / (1.2 ** 2 * vt * denominator);
    const entries = (await simulate(deck())).sensitivity!.entries.filter(e => e.device === 'D1');
    near(entries[0].dc!, expectedIS, 0.001);
    near(entries[1].dc!, expectedN, 0.001);
  });

  it('uses a relative step for IS far below the generic absolute floor', async () => {
    const input = deck().replace('is=1e-14', 'is=1e-20');
    const voltage = (await simulate(input.replace('.sens v(out)', '.op'))).dc!.voltage('out');
    const vt = 8.617333262145e-5 * (27 + 273.15);
    const exponential = Math.exp(voltage / (1.2 * vt));
    const expected = -1000 * (exponential - 1) / (1 + 1000 * 1e-20 * exponential / (1.2 * vt));
    const entry = (await simulate(input)).sensitivity!.entries.find(e => e.parameter === 'diode:is')!;
    near(entry.dc!, expected, 0.001);
  });

  it('perturbs one shared-model instance stamp at a time', async () => {
    const input = deck().replace('D1 out 0 junction', 'D1 out 0 junction\nD2 out 0 junction');
    const entries = (await simulate(input)).sensitivity!.entries.filter(e => /^D[12]$/.test(e.device));
    expect(entries.map(e => `${e.device}:${e.parameter}`)).toEqual([
      'D1:diode:is', 'D1:diode:n', 'D2:diode:is', 'D2:diode:n',
    ]);
    for (const i of [0, 2]) {
      near(entries[i].dc!, -1.39470809063573e12);
      near(entries[i + 1].dc!, 0.271334084229746);
    }
  });

  it('exports distinct control write vectors', async () => {
    const result = await simulate(deck(1, 27, '.control\nsens v(out)\nwrite diode.raw all\n.endc'));
    const raw = result.control!.files!.find(file => file.path === 'diode.raw')!.contents;
    const names = raw.split(/\r?\n/).filter(line => /^\s*\d+\s+d1/.test(line))
      .map(line => line.trim().split(/\s+/)[1]);
    expect(names).toEqual(['d1:is', 'd1:n']);
  });

  it('restores device and operating point on success and induced solve failure', () => {
    const compiled = parse(deck()).compile();
    const original = compiled.devices.find(device => device instanceof Diode) as Diode;
    const options = resolveOptions({ reltol: 1e-12, abstol: 1e-18, vntol: 1e-12 });
    const analysis = compiled.analyses.find(a => a.type === 'sens') as SensitivityAnalysis;
    const before = solveDCOperatingPoint(compiled, options).result.voltage('out');
    solveSensitivity(compiled, analysis, options);
    expect(compiled.devices).toContain(original);
    near(solveDCOperatingPoint(compiled, options).result.voltage('out'), before, 1e-9);
    const rebuild = original.withSensitivityParameter.bind(original);
    const spy = vi.spyOn(original, 'withSensitivityParameter').mockImplementation((key, value) => {
      const copy = rebuild(key, value);
      copy.stamp = () => { throw new Error('injected solve failure'); };
      return copy;
    });
    expect(() => solveSensitivity(compiled, analysis, options)).toThrow('injected solve failure');
    spy.mockRestore();
    expect(compiled.devices).toContain(original);
    near(solveDCOperatingPoint(compiled, options).result.voltage('out'), before, 1e-9);
  });

  it('has no cross-request state leak and accepts explicitly zero RS', async () => {
    const first = (await simulate(deck())).sensitivity;
    await simulate(deck(0.8, 70));
    expect((await simulate(deck())).sensitivity).toEqual(first);
    expect((await simulate(deck().replace('n=1.2', 'n=1.2 rs=0'))).sensitivity).toEqual(first);
  });

  it.each(['bv=10', 'jsw=1e-12', 'level=2', 'rs=1'])('rejects unsupported extension %s', async extension => {
    await expect(simulate(deck().replace('n=1.2', `n=1.2 ${extension}`)))
      .rejects.toThrow(/\.sens does not support.*D1/i);
  });
  it('rejects diode AC sensitivity with nonzero excitation', async () => {
    const input = deck().replace('Vbias in 0 1', 'Vbias in 0 dc 1 ac 1')
      .replace('.sens v(out)', '.sens v(out) ac dec 1 1 10');
    await expect(simulate(input)).rejects.toThrow(/\.sens does not support.*D1/i);
  });
});
