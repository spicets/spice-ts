import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { Diode } from './diode.js';

const deck = (instance: string) => `diode validation
V1 x 0 0.6
D1 x 0 dm ${instance}
.model dm D(IS=1e-14)
.op
.end`;

describe('diode instance finite validation (#2772)', () => {
  it.each(['AREA', 'M', 'TEMP', 'DTEMP'].flatMap(field => [
    [field, '1e999'], [field, '-1e999'],
  ]))(
    'rejects nonfinite named %s=%s in public simulation with element context', async (field, value) => {
      await expect(simulate(deck(`${field}=${value}`))).rejects.toMatchObject({
        code: 'INVALID_CIRCUIT', message: expect.stringMatching(new RegExp(`D1.*${field}`, 'i')),
      });
    },
  );
  it.each(['AREA', 'M', 'TEMP', 'DTEMP'] as const)(
    'rejects nonfinite %s in direct device construction', field => {
      for (const value of [NaN, Infinity, -Infinity]) {
        expect(() => new Diode('Ddirect', [0, -1], {}, false, { [field]: value }))
          .toThrowError(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining('Ddirect') }));
      }
    },
  );
});
