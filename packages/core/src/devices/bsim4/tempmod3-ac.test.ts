import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { UnsupportedModelParameterError } from '../../errors.js';
import { BSIM4 } from './device.js';
import { cases } from './tempmod3-ac-vectors.js';

// Self-authored MIT decks. Identical-deck ngspice-47 reference, captured twice.
// ngspice BSIM4 source a80f6e3e95d51534905b1f23410a951802666656, ECL-2.0.
describe('BSIM4 TEMPMOD=3 AC against ngspice-47', () => {
  it('matches each terminal component and conserves AC current', async () => {
    let max = 0, sum = 0, count = 0, maxKcl = 0, currentMax = 0, currentSum = 0, currentCount = 0;
    for (const c of cases) {
      const result = await simulate(c.deck);
      const ac = result.ac!;
      const amp = c.drive === 'amp';
      const vectors = amp
        ? [ac.voltage('d'), ...['Vg', 'Vdd', 'Vs', 'Vb'].map(n => ac.current(n))]
        : ['Vd', 'Vg', 'Vs', 'Vb'].map(n => ac.current(n));
      expect(ac.frequencies).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(ac.frequencies[i] / c.rows[i][0]).toBeCloseTo(1, 12);
        let kr = 0, ki = 0;
        for (let j = 0; j < vectors.length; j++) {
          const point = vectors[j][i];
          const real = point.magnitude * Math.cos(point.phase * Math.PI / 180);
          const imag = point.magnitude * Math.sin(point.phase * Math.PI / 180);
          if (!amp || j > 0) { kr += real; ki += imag; }
          if (c.temp === 85 && c.m === 3 && c.drive === 'g' && i === 0 && j === 0) {
            console.info(`aligned ${c.pol} 85C M=3 1MHz I(Vd): actual=(${real},${imag}) reference=(${c.rows[i][1]},${c.rows[i][2]})`);
          }
          for (const [actual, reference] of [[real, c.rows[i][1 + 2 * j]], [imag, c.rows[i][2 + 2 * j]]]) {
            const error = Math.abs(actual - reference);
            max = Math.max(max, error); sum += error * error; count++;
            if (!amp || j > 0) { currentMax = Math.max(currentMax, error); currentSum += error * error; currentCount++; }
            expect(error, `${c.pol} ${c.temp}C M=${c.m} ${c.drive} ${i} vector ${j} actual=${actual} reference=${reference}`).toBeLessThanOrEqual(1e-12 + 2e-5 * Math.abs(reference));
          }
        }
        maxKcl = Math.max(maxKcl, Math.hypot(kr, ki));
        expect(Math.hypot(kr, ki)).toBeLessThanOrEqual(1e-12);
      }
    }
    console.info(`AC parity ${cases.length} decks ${count} components max=${max} rms=${Math.sqrt(sum / count)} currentMax=${currentMax} currentRms=${Math.sqrt(currentSum / currentCount)} maxKCL=${maxKcl}`);
  }, 120_000);
  it.each(['tran', 'noise'])('retains typed TEMPMOD=3 %s rejection', analysis => {
    const device = new BSIM4('M', [0, 1, -1, -1], { version: '4.8.3', tempmod: 3 }, { l: 1e-6, w: 4e-6 }, 1);
    expect(() => device.assertAnalyses([analysis])).toThrow(UnsupportedModelParameterError);
  });
  it('uses the mode 3 hot mobility law and temperature-dependent junction charge', async () => {
    const gate = cases.find(c => c.pol === 'n' && c.temp === 85 && c.m === 3 && c.drive === 'g')!;
    const body = cases.find(c => c.pol === 'n' && c.temp === 85 && c.m === 3 && c.drive === 'b')!;
    const current = async (deck: string) => (await simulate(deck)).ac!.current('Vd');
    const hot = await current(gate.deck);
    const mode2 = await current(gate.deck.replace('TEMPMOD=3 UA1', 'TEMPMOD=2 UA1'));
    expect(Math.abs(hot[0].magnitude - mode2[0].magnitude)).toBeGreaterThan(1e-6);
    const charged = await current(body.deck);
    const noTempCoefficients = await current(body.deck.replace('TCJ=0.001 TCJSW=0.0007 TCJSWG=0.0005', 'TCJ=0 TCJSW=0 TCJSWG=0'));
    const imaginary = (point: typeof charged[number]) => point.magnitude * Math.sin(point.phase * Math.PI / 180);
    expect(Math.abs(imaginary(charged[2]) - imaginary(noTempCoefficients[2]))).toBeGreaterThan(1e-12);
  });
  it.each(['MOBMOD=1', 'WPEMOD=1', 'RDSMOD=1'])('keeps %s with TEMPMOD=3 AC typed unsupported', async parameter => {
    const deck = cases[0].deck.replace('TEMPMOD=3 UA1', `TEMPMOD=3 ${parameter} UA1`);
    await expect(simulate(deck)).rejects.toThrow(UnsupportedModelParameterError);
  });
  it.each([0, 1, 2])('retains TEMPMOD=%i AC support', async mode => {
    const result = await simulate(cases[0].deck.replace('TEMPMOD=3 UA1', `TEMPMOD=${mode} UA1`));
    expect(result.ac!.frequencies).toHaveLength(3);
    expect(result.ac!.current('Vd').every(point => Number.isFinite(point.magnitude))).toBe(true);
  });
});
