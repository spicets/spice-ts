import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { simulate } from '../simulate.js';
import { resolveHFET1Instance, resolveHFET1Model } from './hfet1-model.js';
import { HFET1 } from './hfet1.js';
import oracle from './hfet1-threshold-lambda-temp-oracle.js';

// Self-authored MIT deck, identical bytes fed to ngspice-47 a80f6e3.
// ngspice source: src/spicelib/devices/hfet1/hfettemp.c:70-80 and hfetload.c:593,630.
const deck = (temp: number, l: number, w: number, coef: string, gate: number, analysis: string) => `HFET1 temperature coefficients #3186
VD d 0 ${analysis === 'dc' ? 0 : 0.1}
VG g 0 ${gate}
Z1 d g 0 h L=${l}u W=${w}u
.model h nhfet level=5 mu=0.4 ${coef} js1s=0 js1d=0
.temp ${temp}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
${analysis === 'dc' ? '.dc VD -0.1 0.1 0.05' : '.op'}
.control
set numdgt=15
run
print i(vd) i(vg)
.endc
.end
`;

describe('HFET1 threshold and lambda temperature coefficients', () => {
  it('retains the byte-identical ngspice reference deck', () => {
    const bytes = deck(85, 2, 30, 'kvto=0.001 klambda=0.002', 0.2, 'op');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('47bb81ab10a31e7d9ef93ebd0816adaac4ebadb6ecf8a2addc085f0cdb0cbfd7');
  });
  it.each(oracle)('matches ngspice $analysis at $temp C L=$l W=$w $coef VG=$gate', async ({ temp, l, w, coef, gate, analysis, rows }) => {
    const result = await simulate(deck(temp, l, w, coef, gate, analysis));
    const actual = analysis === 'dc' ? result.dcSweep!.current('VD') : [result.dc!.current('VD')];
    expect(actual.length).toBe(rows.length);
    rows.forEach(([, expected], i) => {
      expect(Math.abs(actual[i] - expected)).toBeLessThanOrEqual(1e-12 + 1e-5 * Math.abs(expected));
    });
  });

  it('updates from nominal values without compounding and isolates shared instances', () => {
    const model = resolveHFET1Model({ name: 'h', type: 'NHFET', params: {
      LEVEL: 5, KMU: 0.001, KVTO: 0.001, KLAMBDA: 0.002,
    } });
    const first = resolveHFET1Instance();
    const second = resolveHFET1Instance({ TEMP: 85, DTEMP: 20 });
    const a = new HFET1('A', [0, 1, -1], model, first, -15);
    new HFET1('B', [0, 1, -1], model, second, -15);
    expect(first.effectiveThreshold).toBeCloseTo(0.192, 12);
    expect(first.effectiveLambda).toBeCloseTo(0.066, 12);
    expect(second.effectiveThreshold).toBeCloseTo(0.092, 12);
    expect(second.effectiveLambda).toBeCloseTo(0.266, 12);
    expect(second.effectiveMobility).toBeCloseTo(0.342, 12);
    a.setTemperature(85);
    a.setTemperature(27);
    expect(first.effectiveThreshold).toBeCloseTo(model.VTO, 12);
    expect(first.effectiveLambda).toBeCloseTo(model.LAMBDA, 12);
    expect(first.effectiveMobility).toBeCloseTo(model.MU, 12);
    a.setTemperature(-15);
    expect(first.effectiveThreshold).toBeCloseTo(0.192, 12);
    expect(second.effectiveThreshold).toBeCloseTo(0.092, 12);
    const offset = resolveHFET1Instance({ DTEMP: 20 });
    new HFET1('C', [0, 1, -1], model, offset, 65);
    expect(offset.effectiveThreshold).toBeCloseTo(second.effectiveThreshold!, 12);
    expect(offset.effectiveLambda).toBeCloseTo(second.effectiveLambda!, 12);
  });

  it('honors instance TEMP over DTEMP and circuit temperature through the public API', async () => {
    const base = deck(85, 1, 10, 'kvto=0.001 klambda=0.002 kmu=0.001', 0.1, 'op');
    const current = async (input: string) => (await simulate(input)).dc!.current('VD');
    const at85 = await current(base);
    expect(await current(base.replace('.temp 85', '.temp 65').replace('W=10u', 'W=10u DTEMP=20'))).toBe(at85);
    expect(await current(base.replace('.temp 85', '.temp -15').replace('W=10u', 'W=10u TEMP=85 DTEMP=20'))).toBe(at85);
  });

  it('preserves implicit zero temperature coefficients', async () => {
    const explicit = deck(85, 1, 10, 'kvto=0 klambda=0', 0.1, 'op');
    const implicit = explicit.replace('kvto=0 klambda=0 ', '');
    expect((await simulate(explicit)).dc!.current('VD')).toBe((await simulate(implicit)).dc!.current('VD'));
  });

  it('uses the temperature-adjusted channel in AC and transient analysis', async () => {
    const input = (coef: string, analysis: string) => `HFET1 dynamic temperature #3186
VS supply 0 1
RD supply d 1000
VG g 0 DC 0.1 AC 1
Z1 d g 0 h L=1u W=10u
.model h nhfet level=5 ${coef} js1s=0 js1d=0
.temp 85
${analysis}
.end
`;
    const plainAC = await simulate(input('kvto=0 klambda=0', '.ac lin 1 1k 1k'));
    const hotAC = await simulate(input('kvto=0.001 klambda=0.002', '.ac lin 1 1k 1k'));
    expect(hotAC.ac!.voltage('d')[0].magnitude).not.toBe(plainAC.ac!.voltage('d')[0].magnitude);
    const plainTran = await simulate(input('kvto=0 klambda=0', '.tran 1n 3n'));
    const hotTran = await simulate(input('kvto=0.001 klambda=0.002', '.tran 1n 3n'));
    expect(hotTran.transient!.voltage('d')[0]).not.toBe(plainTran.transient!.voltage('d')[0]);
  });
});
