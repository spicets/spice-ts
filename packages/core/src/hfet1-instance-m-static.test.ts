import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from './simulate.js';
import { resolveHFET1Instance } from './devices/hfet1-model.js';

interface Reference {
  m: string;
  modelM: string;
  analysis: 'op' | 'dc';
  sha256: string;
  rows: number[][];
}

const references: Reference[] = JSON.parse(readFileSync(new URL('./hfet1-instance-m-static-oracle.json', import.meta.url), 'utf8'));
const deck = (m: string, modelM: string, analysis: 'op' | 'dc') => `HFETA loaded resistance control MIT
VD supply 0 1
Rload supply d 1k
VG g 0 0.5
VS s 0 0
Z1 d g s MOD l=1u w=10u${m ? ` m=${m}` : ''}
.model MOD NHFET (LEVEL=5 VT0=0.3 RD=60 RS=60 JS1S=1e-12 JS1D=1e-12 M=${modelM})
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
${analysis === 'op' ? '.op' : '.dc VD 0.5 1 0.5'}
.end`;

describe('HFETA instance M static', () => {
  it('matches twice-repeated ngspice-47 loaded OP/DC vectors', async () => {
    const errors: Record<string, number[]> = { voltage: [], current: [] };
    const relative: Record<string, number[]> = { voltage: [], current: [] };
    const losses: string[] = [];
    let maxKcl = 0;
    let maxNativeKcl = 0;
    for (const ref of references) {
      const input = deck(ref.m, ref.modelM, ref.analysis);
      expect(createHash('sha256').update(input).digest('hex')).toBe(ref.sha256);
      const result = await simulate(input);
      const op = result.dc;
      const dc = result.dcSweep;
      for (let i = 0; i < ref.rows.length; i++) {
        const values = op
          ? [op.voltage('d'), op.voltage('g'), op.voltage('s'), op.voltage('supply'), op.current('VD'), op.current('VG'), op.current('VS')]
          : [dc!.voltage('d')[i], dc!.voltage('g')[i], dc!.voltage('s')[i], dc!.voltage('supply')[i], dc!.current('VD')[i], dc!.current('VG')[i], dc!.current('VS')[i]];
        if (dc) expect(dc.sweepValues[i]).toBeCloseTo(ref.rows[i][0], 12);
        const kcl = Math.abs(values[4] + values[5] + values[6]);
        const nativeKcl = Math.abs(ref.rows[i][5] + ref.rows[i][6] + ref.rows[i][7]);
        maxKcl = Math.max(maxKcl, kcl);
        maxNativeKcl = Math.max(maxNativeKcl, nativeKcl);
        expect(kcl).toBeLessThan(1e-12);
        expect(nativeKcl).toBeLessThan(1e-12);
        values.forEach((value, j) => {
          const expected = ref.rows[i][j + 1];
          const kind = j < 4 ? 'voltage' : 'current';
          const error = Math.abs(value - expected);
          errors[kind].push(error);
          relative[kind].push(error / Math.max(Math.abs(expected), Number.MIN_VALUE));
          if (!Number.isFinite(value) || error > (j < 4 ? 1e-8 : 1e-12) + 1e-5 * Math.abs(expected)) {
            losses.push(`${ref.m}/${ref.modelM}/${ref.analysis}/${i}/${j}: ${value} vs ${expected}, error ${error}`);
          }
        });
      }
    }
    const rms = (xs: number[]) => Math.sqrt(xs.reduce((sum, x) => sum + x * x, 0) / xs.length);
    for (const kind of ['voltage', 'current']) {
      console.log(`${kind}: ${errors[kind].length} values, max/RMS abs ${Math.max(...errors[kind])}/${rms(errors[kind])}, relative ${Math.max(...relative[kind])}/${rms(relative[kind])}`);
    }
    console.log('losses', JSON.stringify(losses));
    console.log(`max KCL residual: spice-ts ${maxKcl} A, ngspice ${maxNativeKcl} A`);
    expect(losses).toEqual([]);
  });

  it('preserves omitted M bit-for-bit in OP and DC', async () => {
    for (const analysis of ['op', 'dc'] as const) {
      const a = await simulate(deck('', '3', analysis));
      const b = await simulate(deck('1', '3', analysis));
      if (analysis === 'op') {
        expect(a.dc!.voltage('d')).toBe(b.dc!.voltage('d'));
        for (const name of ['VD', 'VG', 'VS']) expect(a.dc!.current(name)).toBe(b.dc!.current(name));
      } else {
        expect(a.dcSweep!.voltage('d')).toEqual(b.dcSweep!.voltage('d'));
        for (const name of ['VD', 'VG', 'VS']) expect(a.dcSweep!.current(name)).toEqual(b.dcSweep!.current(name));
      }
    }
  });

  it('retains the instance M through subcircuit expansion', async () => {
    const direct = deck('3', '3', 'op');
    const nested = direct.replace('Z1 d g s MOD l=1u w=10u m=3', '.subckt cell d g s\nZ1 d g s MOD l=1u w=10u m=3\n.ends\nX1 d g s cell');
    expect((await simulate(nested)).dc!.voltage('d')).toBe((await simulate(direct)).dc!.voltage('d'));
  });

  it('varies model and instance M independently', async () => {
    const voltage = async (m: string, modelM: string) => (await simulate(deck(m, modelM, 'op'))).dc!.voltage('d');
    const baseline = await voltage('1', '3');
    expect(await voltage('', '3')).toBe(baseline);
    expect(await voltage('0.5', '3')).not.toBe(baseline);
    expect(await voltage('1', '2')).not.toBe(baseline);
  });

  it.each([0, -1, NaN, Infinity, -Infinity])('rejects invalid instance M=%s', m => {
    expect(() => resolveHFET1Instance({ M: m })).toThrow(/M.*finite and positive/);
  });

  it.each(['0', '-1', '1e999'])('reports invalid M=%s through public parsing', async m => {
    await expect(simulate(deck(m, '3', 'op'))).rejects.toMatchObject({ name: 'ParseError', message: expect.stringMatching(/M.*(finite|Invalid)/i) });
  });

  it('rejects unrepresentable scaled series resistance with device context', async () => {
    await expect(simulate(deck('1e-320', '3', 'op'))).rejects.toThrow(/Z1.*M.*series resistance/i);
  });

  it.each(['RD', 'RS'])('rejects %s when M scales it below the resistor minimum', async parameter => {
    for (const [resistance, multiplier] of [['1e-12', '3'], ['1e-6', '1e7'], ['1e-13', '1']]) {
      const input = deck(multiplier, '3', 'op').replace('RD=60 RS=60', `${parameter}=${resistance}`);
      await expect(simulate(input)).rejects.toThrow(/Z1.*M.*series resistance/i);
    }
  });

  it.each(['RD', 'RS'])('accepts %s at the resistor minimum after scaling', async parameter => {
    const input = deck('3', '3', 'op').replace('RD=60 RS=60', `${parameter}=3e-12`);
    const result = await simulate(input);
    expect(result.warnings.some(warning => /too small/.test(warning.message))).toBe(false);
  });

  it.each(['.tran 1n 2n', '.ac lin 2 1 2'])('rejects unsupported dynamic M for %s', async analysis => {
    await expect(simulate(deck('3', '3', 'op').replace('\n.op\n', `\n${analysis}\n`))).rejects.toThrow(/multiplicity.*only for OP\/DC/i);
  });
});
