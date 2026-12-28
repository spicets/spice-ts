import { describe, expect, it } from 'vitest';
import { MES } from '../devices/mes.js';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveOptions } from '../types.js';
import { solveDCOperatingPoint } from './dc.js';
import { solveSensitivity } from './sensitivity.js';

// Self-authored MIT deck. ngspice-47 -b, .control: set numdgt=15,
// sens v(out), print all. Native vectors z1:vt0, z1:beta, z2:vt0, z2:beta.
const references = [
  [-0.5, [1.752771652103246, -1556.03139289310, 0.8763858260516229, -778.015696446550]],
  [-1, [1.396580323563009, -789.370959046779, 0.6982901617815045, -394.685479523390]],
  [-1.5, [0.8479593570216883, -226.779461126490, 0.4239796785108442, -113.389730563245]],
] as const;

function deck(bias: number): string {
  return `MES native sensitivity semantics
Vdd supply 0 5
Vg gate 0 ${bias}
R1 supply out 1k
Z1 out gate 0 mod area=1
Z2 out gate 0 mod area=0.5
.model mod nmf (vto=-2 beta=.001 lambda=.01)
.options reltol=1e-12 abstol=1e-18 vntol=1e-12
.sens v(out)
.end`;
}

describe('MES DC sensitivity', () => {
  it('matches ngspice native per-instance VTO and BETA at three conducting biases', async () => {
    const errors: number[] = [];
    for (const [bias, reference] of references) {
      const entries = (await simulate(deck(bias))).sensitivity!.entries.filter(e => /^Z[12]$/.test(e.device));
      expect(entries.map(e => `${e.device}:${e.parameter}`))
        .toEqual(['Z1:mes:vto', 'Z1:mes:beta', 'Z2:mes:vto', 'Z2:mes:beta']);
      for (const [index, entry] of entries.entries()) {
        expect(Number.isFinite(reference[index])).toBe(true);
        expect(reference[index]).not.toBe(0);
        expect(Number.isFinite(entry.dc)).toBe(true);
        expect(Math.sign(entry.dc!)).toBe(Math.sign(reference[index]));
        errors.push(Math.abs((entry.dc! - reference[index]) / reference[index]));
        console.log(`bias=${bias} ${entry.device}:${entry.parameter} native=${reference[index]} actual=${entry.dc}`);
        expect(Math.abs(entry.dc! - reference[index])).toBeLessThanOrEqual(1e-10 + 0.01 * Math.abs(reference[index]));
      }
    }
    console.log(`MES matched=${errors.length} max-relative=${Math.max(...errors)} rms-relative=${Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length)}`);
  });

  it('restores both devices and operating point after repeated invocations', () => {
    const compiled = parse(deck(-0.5)).compile();
    const analysis = compiled.analyses.find(a => a.type === 'sens');
    if (!analysis || analysis.type !== 'sens') throw new Error('missing sensitivity analysis');
    const devices = compiled.devices.filter((device): device is MES => device instanceof MES);
    expect(devices).toHaveLength(2);
    const models = devices.map(device => ({ ...device.model }));
    const options = resolveOptions({ reltol: 1e-12, abstol: 1e-18, vntol: 1e-12 });
    const before = solveDCOperatingPoint(compiled, options).result.voltage('out');
    const first = solveSensitivity(compiled, analysis, options);
    expect(solveSensitivity(compiled, analysis, options)).toEqual(first);
    for (const [index, device] of devices.entries()) {
      expect(compiled.devices).toContain(device);
      expect(device.model).toEqual(models[index]);
    }
    expect(solveDCOperatingPoint(compiled, options).result.voltage('out')).toBeCloseTo(before, 10);
  });

  it.each(['rd=10', 'rs=10', 'level=2'])('rejects unsupported MES %s', async parameter => {
    await expect(simulate(deck(-0.5).replace('lambda=.01', `lambda=.01 ${parameter}`)))
      .rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });

  it('rejects AC sensitivity', async () => {
    await expect(simulate(deck(-0.5).replace('.sens v(out)', '.sens v(out) ac dec 1 1 10')))
      .rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });

  it('rejects NHFET sensitivity even when level 1 resolves to MES', async () => {
    await expect(simulate(deck(-0.5).replace('mod nmf', 'mod nhfet')))
      .rejects.toMatchObject({ code: 'INVALID_CIRCUIT' });
  });
});
