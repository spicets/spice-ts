import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';
import { cases } from './permod0-ac-vectors.js';

function componentError(actual: number, reference: number): number {
  const error = Math.abs(actual - reference);
  expect(Number.isFinite(error), `non-finite component error: actual=${actual} reference=${reference}`).toBe(true);
  return error;
}

// Self-authored MIT decks; generated twice with ngspice-47.
describe('BSIM4 PERMOD AC against ngspice-47', () => {
  it.each([[NaN, 0], [Infinity, 0], [0, NaN], [0, Infinity], [Number.MAX_VALUE, -Number.MAX_VALUE]])(
    'rejects non-finite component errors for actual=%s reference=%s', (actual, reference) => {
      expect(() => componentError(actual, reference)).toThrow();
    },
  );
  it.each([0, 1])('PERMOD=%i matches output and source currents and conserves current', async permod => {
    let max = 0, sum = 0, count = 0, maxKcl = 0;
    const losses: string[] = [];
    const selected = cases.filter(c => c.permod === permod);
    for (const c of selected) {
      const ac = (await simulate(c.deck)).ac!;
      const vectors = [ac.voltage('d'), ...['Vg', 'Vdd', 'Vs', 'Vb'].map(n => ac.current(n))];
      expect(ac.frequencies).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(ac.frequencies[i] / c.rows[i][0]).toBeCloseTo(1, 12);
        let kr = 0, ki = 0;
        for (let j = 0; j < vectors.length; j++) {
          const point = vectors[j][i];
          const real = point.magnitude * Math.cos(point.phase * Math.PI / 180);
          const imag = point.magnitude * Math.sin(point.phase * Math.PI / 180);
          if (j > 0) { kr += real; ki += imag; }
          for (const [actual, reference] of [[real, c.rows[i][1 + 2 * j]], [imag, c.rows[i][2 + 2 * j]]]) {
            const error = componentError(actual, reference);
            max = Math.max(max, error); sum += error * error; count++;
            if (error > 1e-12 + 2e-5 * Math.abs(reference)) losses.push(`${c.pol} nf=${c.nf} ${c.edge} ${c.temp}C sidewall=${c.sidewall} permod=${c.permod} freq=${i} vector=${j} actual=${actual} reference=${reference}`);
          }
        }
        maxKcl = Math.max(maxKcl, Math.hypot(kr, ki));
      }
    }
    console.info(`PERMOD=${permod} AC parity ${selected.length} decks ${count} components max=${max} rms=${Math.sqrt(sum / count)} maxKCL=${maxKcl} losses=${losses.length}`);
    expect(maxKcl).toBeLessThanOrEqual(1e-12);
    expect(losses).toEqual([]);
  }, 120_000);
  it('exercises sidewall charge and the explicit-perimeter selector', () => {
    const get = (sidewall: number, permod: number) => cases.find(c =>
      c.pol === 'n' && c.nf === 2 && c.edge === 'above' && c.temp === 27 && c.sidewall === sidewall && c.permod === permod)!.rows[2];
    const active = get(1, 0), noSidewall = get(0, 0), corrected = get(1, 1);
    const delta = (a: number[], b: number[]) => Math.hypot(a[1] - b[1], a[2] - b[2]);
    expect(delta(active, noSidewall)).toBeGreaterThan(0.002);
    expect(delta(active, corrected)).toBeGreaterThan(0.0008);
  });
});
