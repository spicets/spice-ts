import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from './errors.js';
import { simulate } from './simulate.js';
import { DEFAULT_OPTIONS, resolveOptions } from './types.js';

const names = ['abstol', 'vntol', 'reltol', 'trtol', 'chgtol'] as const;
const values = [NaN, Infinity, -Infinity];
const cases = names.flatMap(name => values.map(value => [name, value] as const));
const deck = `Finite tolerance control
V1 in 0 1
R1 in out 1k
C1 out 0 1u
D1 out 0 dm
.model dm D IS=1e-14
`;

describe('finite convergence options', () => {
  it.each(cases)('rejects %s=%s during option resolution', (name, value) => {
    try {
      resolveOptions({ [name]: value });
      expect.fail('expected invalid options to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidCircuitError);
      expect(error).toMatchObject({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(name) });
    }
  });

  it.each([['.op', 'abstol', NaN], ['.tran 0.1m 1m', 'chgtol', Infinity]] as const)(
    'rejects invalid %s input before simulation', async (analysis, name, value) => {
      await expect(simulate(`${deck}${analysis}\n.end`, { [name]: value })).rejects.toMatchObject({
        name: 'InvalidCircuitError', code: 'INVALID_CIRCUIT', message: expect.stringContaining(name),
      });
    },
  );

  it('preserves defaults and all finite values, including zero and negatives', () => {
    for (const name of names) {
      expect(resolveOptions()[name]).toBe(DEFAULT_OPTIONS[name]);
      for (const value of [0, -1, 1e-8]) expect(resolveOptions({ [name]: value })[name]).toBe(value);
    }
  });

  it('runs finite-option diode OP and RC transient controls', async () => {
    const options = { abstol: 1e-12, vntol: 1e-6, reltol: 1e-3, trtol: 7, chgtol: 1e-14 };
    const op = await simulate(`${deck}.op\n.end`, options);
    const tran = await simulate(`${deck}.tran 0.1m 1m\n.end`, options);
    expect(op.dc!.voltage('out')).toBeGreaterThan(0);
    expect(Number.isFinite(op.dc!.voltage('out'))).toBe(true);
    expect(tran.transient!.time.length).toBeGreaterThan(1);
    expect(tran.transient!.voltage('out').every(Number.isFinite)).toBe(true);
  });
});
