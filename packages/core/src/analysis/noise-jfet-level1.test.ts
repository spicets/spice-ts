import { describe, expect, it } from 'vitest';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

// Independently authored MIT-licensed decks. Reference: ngspice-47 -b -r,
// SPICE_ASCIIRAWFILE=1, on these exact decks (five points, 10 Hz to 100 kHz).
const cases = [
  { name: 'NJF thermal', type: 'NJF', sign: 1, kf: 0, temp: 27, inst: '',
    out: [1.102532619964819e-8, 1.102532619964819e-8, 1.102532619964819e-8],
    input: [2.756331556802875e-9, 2.756331556802875e-9, 2.756331556802875e-9],
    total: [3.486339943649614e-6, 8.715849880913660e-7] },
  { name: 'NJF flicker', type: 'NJF', sign: 1, kf: 1e-12, temp: 27, inst: '',
    out: [7.096276376945037e-6, 7.097124251550851e-7, 7.181406202009244e-8],
    input: [1.774069098671432e-6, 1.774281067323415e-7, 1.795351554990690e-8],
    total: [6.819242788021116e-5, 1.704810701267311e-5] },
  { name: 'PJF hot flicker', type: 'PJF', sign: -1, kf: 1e-12, temp: 67, inst: '',
    out: [7.096277525487415e-6, 7.097238385739572e-7, 7.192676221808024e-8],
    input: [1.774069385807027e-6, 1.774309600870667e-7, 1.798169059947429e-8],
    total: [6.820430359178775e-5, 1.705107594057466e-5] },
  { name: 'NJF hot AREA and M', type: 'NJF', sign: 1, kf: 1e-12, temp: 77, inst: 'AREA=2 M=3',
    out: [1.372270609176744e-6, 1.372363343180842e-7, 1.381605310978881e-8],
    input: [1.275182351123672e-6, 1.275268524189380e-7, 1.283856622008354e-8],
    total: [1.317949927330975e-5, 1.224704861969921e-5] },
];

function deck(c: typeof cases[number]): string {
  return `JFET noise amplifier
VDD vdd 0 ${c.sign * 10}
VIN gate 0 DC ${-c.sign} AC 1
Rload vdd out 2k
J1 out gate 0 JMOD ${c.inst}
.model JMOD ${c.type} (LEVEL=1 VTO=-2 BETA=1m KF=${c.kf} AF=1.3)
.temp ${c.temp}
.noise v(out) VIN dec 1 10 100k
.end
`;
}

function close(actual: number, reference: number): void {
  expect(Math.abs(actual - reference)).toBeLessThanOrEqual(1e-18 + 1e-4 * Math.abs(reference));
}

describe('level-1 JFET channel noise', () => {
  it.each(cases)('matches ngspice-47 on $name', async c => {
    const result = (await simulate(deck(c))).noise!;
    for (const [j, i] of [0, 2, 4].entries()) {
      close(result.outputNoiseDensity[i], c.out[j]);
      close(result.inputNoiseDensity[i], c.input[j]);
    }
    close(result.integratedOutputNoise!, c.total[0]);
    close(result.integratedInputNoise!, c.total[1]);
  });

  it('matches an independent resistor plus channel thermal source', async () => {
    const result = (await simulate(deck(cases[0]))).noise!;
    const k = 1.380649e-23;
    const expected = Math.sqrt(4 * k * 300.15 * (1 / 2000 + 2 / 3 * 0.002)) * 2000;
    close(result.outputNoiseDensity[0], expected);
    close(result.integratedOutputNoise!, expected * Math.sqrt(100000 - 10));
  });

  it.each(['LEVEL=2', 'KF=-1', 'AF=0', 'RD=10', 'RS=10'])(
    'explicitly rejects unsupported %s', async parameter => {
      const [key] = parameter.split('=');
      const input = /^(LEVEL|KF|AF)$/.test(key)
        ? deck(cases[0]).replace(new RegExp(`${key}=[^ )]+`), parameter)
        : deck(cases[0]).replace(' AF=1.3)', ` AF=1.3 ${parameter})`);
      await expect(simulate(input)).rejects.toBeInstanceOf(InvalidCircuitError);
    },
  );
});
