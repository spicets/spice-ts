import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulate } from '../index.js';
import { InvalidCircuitError, UnsupportedModelParameterError } from '../errors.js';
import { resolveBSIM1Model } from './bsim1.js';
import { resolveBSIM2Model } from './bsim2.js';

const models = [
  { name: 'BSIM1', level: 4, resolve: resolveBSIM1Model, mobility: 'MUZ', sized: 'LU0' },
  { name: 'BSIM2', level: 5, resolve: resolveBSIM2Model, mobility: 'MU0', sized: 'LMUS0' },
] as const;

describe.each(models)('$name model validation', ({ name, level, resolve, mobility, sized }) => {
  it.each(['TOX', 'TEMP', mobility, sized, `W${sized.slice(1)}`])(
    'rejects nonfinite %s values with model and parameter context', parameter => {
      for (const value of [NaN, Infinity, -Infinity]) {
        const params = { TOX: 0.03, [parameter.toLowerCase()]: value };
        try {
          resolve('sample', params, 1);
          expect.fail(`accepted ${parameter}=${value}`);
        } catch (error) {
          expect(error).toBeInstanceOf(InvalidCircuitError);
          expect((error as Error).message).toContain(name);
          expect((error as Error).message).toContain('sample');
          expect((error as Error).message).toContain(parameter);
        }
      }
    },
  );

  it('retains defaults, undefined values, finite zero and negative coefficients', () => {
    const baseline = resolve('sample', { TOX: 0.03 }, 1);
    expect(resolve('sample', { TOX: 0.03, TEMP: undefined }, 1)).toEqual(baseline);
    const model = resolve('sample', { TOX: 0.03, [mobility]: 0, [sized]: -0.5 }, -1);
    expect(model.params[mobility]).toBe(0);
    expect(model.params[sized]).toBe(-0.5);
    expect(() => resolve('sample', { TOX: 0.03, UNKNOWN: Infinity }, 1))
      .toThrow(UnsupportedModelParameterError);
    expect(() => resolve('sample', { TOX: 0.03, UNKNOWN: undefined }, 1))
      .toThrow(UnsupportedModelParameterError);
  });

  it('rejects an overflow literal through the public netlist path', async () => {
    const deck = `overflow\nVD d 0 1\nVG g 0 2\nM1 d g 0 0 mod L=5u W=50u\n.model mod NMOS (LEVEL=${level} TOX=1e309)\n.op\n.end`;
    await expect(simulate(deck)).rejects.toThrow();
  });

  it.each(['NMOS', 'PMOS'])('finite and default %s OP/DC controls', async polarity => {
    const sign = polarity === 'NMOS' ? 1 : -1;
    const card = level === 4 ? 'TOX=0.03 VFB=-1 PHI=0.8 K1=1.3 MUZ=600 U0=0.05 N0=200' : '';
    const deck = `control\nVD d 0 ${sign}\nVG g 0 ${2 * sign}\nM1 d g 0 0 mod L=5u W=50u\n.model mod ${polarity} (LEVEL=${level} ${card})\n.op\n.dc VG 0 ${3 * sign} ${0.5 * sign}\n.end`;
    const result = await simulate(deck);
    const values = [result.dc!.voltage('d'), result.dc!.current('VD'), ...result.dcSweep!.sweepValues, ...result.dcSweep!.current('VD')];
    expect(values.every(Number.isFinite)).toBe(true);
    if (process.env.BSIM_CONTROL_RECEIPTS === '1') {
      console.log(`${name} ${polarity} ${createHash('sha256').update(new Uint8Array(new Float64Array(values).buffer)).digest('hex')} ${JSON.stringify(values)}`);
    }
  });
});
