// Self-authored MIT decks. Oracle: ngspice-47, `ngspice -b deck.cir` with
// `noise v(out) Vin dec 1 1k 100k`, `setplot noise1`, and
// `set numdgt=16; wrdata result.txt onoise_spectrum inoise_spectrum`.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/mos1/mos1noi.c#L141-L190
import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

// Each row: reverse body bias, KF, multiplicity, then [output, input] per frequency.
// Both polarities were measured independently and produce identical values.
const references = [
  [0.5, 0, 1, [[9.826258011117555e-9, 2.133797289986422e-9], [9.826258011117555e-9, 2.133797289986422e-9], [9.826258011117555e-9, 2.133797289986422e-9]]],
  [0.5, 0, 2, [[2.0018551518303328e-9, 2.067826411273581e-9], [2.0018551518303328e-9, 2.067826411273581e-9], [2.0018551518303328e-9, 2.067826411273581e-9]]],
  [0.5, 1e-25, 1, [[7.837215889637661e-7, 1.7018716593261356e-7], [2.48009783501861e-7, 5.385596463349972e-8], [7.897964980369907e-8, 1.715063481180085e-8]]],
  [0.5, 1e-25, 2, [[1.1650923685874226e-7, 1.2034880591313423e-7], [3.6892369251440995e-8, 3.810815954532795e-8], [1.1819956537250278e-8, 1.2209483930685255e-8]]],
  [1, 0, 1, [[9.487741056940528e-9, 2.2302098181392993e-9], [9.487741056940528e-9, 2.2302098181392993e-9], [9.487741056940528e-9, 2.2302098181392993e-9]]],
  [1, 0, 2, [[3.5912127687736367e-9, 1.865038762967655e-9], [3.5912127687736367e-9, 1.865038762967655e-9], [3.5912127687736367e-9, 1.865038762967655e-9]]],
  [1, 1e-25, 1, [[7.240141606561388e-7, 1.7018840205235232e-7], [2.29130238053358e-7, 5.385987069760699e-8], [7.301425960979163e-8, 1.716289659136612e-8]]],
  [1, 1e-25, 2, [[2.3173044853584906e-7, 1.2034549243007594e-7], [7.335875684673317e-8, 3.809769399126909e-8], [2.3446915550778837e-8, 1.2176779597819484e-8]]],
] as const;

function deck(polarity: number, bias: number, kf: number, m: number): string {
  return `MOS1 body flicker MIT fixture
Vdd vdd 0 ${polarity * 5}
Vin gate 0 DC ${polarity * 2} AC 1
Vbody body 0 ${-polarity * bias}
Gload out vdd out vdd 0.0005
M1 out gate 0 body MOD W=10u L=1u M=${m}
.model MOD ${polarity === 1 ? 'NMOS' : 'PMOS'} (LEVEL=1 VTO=${polarity * 0.7} KP=200u LAMBDA=.02 GAMMA=.5 PHI=.6 KF=${kf} AF=1 NLEV=2)
.temp 27
.noise v(out) Vin dec 1 1k 100k
.end`;
}

describe('MOS1 body-biased NLEV=2 flicker noise', () => {
  it.each([0, 1])('rejects body-biased NLEV=%i with flicker', async nlev => {
    await expect(simulate(deck(1, 0.5, 1e-25, 1).replace('NLEV=2', `NLEV=${nlev}`)))
      .rejects.toBeInstanceOf(InvalidCircuitError);
  });
  it('rejects a forward-biased junction with flicker', async () => {
    await expect(simulate(deck(1, -0.5, 1e-25, 1)))
      .rejects.toThrow(new InvalidCircuitError(".noise requires reverse-biased MOSFET bulk junctions for 'M1'"));
  });
  for (const polarity of [1, -1]) for (const [bias, kf, m, expected] of references) {
    it(`matches ngspice-47 polarity=${polarity} bias=${bias} KF=${kf} M=${m}`, async () => {
      const input = deck(polarity, bias, kf, m);
      const noise = (await simulate(input)).noise!;
      const repeat = (await simulate(input)).noise!;
      expect(noise.frequencies).toEqual([1000, 10000, 100000]);
      expect(repeat.outputNoiseDensity).toEqual(noise.outputNoiseDensity);
      expect(repeat.inputNoiseDensity).toEqual(noise.inputNoiseDensity);
      for (let i = 0; i < expected.length; i++) {
        for (const [actual, reference] of [[noise.outputNoiseDensity[i], expected[i][0]], [noise.inputNoiseDensity[i], expected[i][1]]]) {
          expect(Number.isFinite(actual)).toBe(true);
          expect(actual).toBeGreaterThanOrEqual(0);
          expect(Math.abs(actual - reference) / Math.max(reference, 1e-20)).toBeLessThan(0.01);
        }
      }
    });
  }
});
