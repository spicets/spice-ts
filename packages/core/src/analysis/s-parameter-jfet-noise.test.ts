import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { InvalidCircuitError } from '../errors.js';
import { readFileSync } from 'node:fs';

const cases: Array<{ name: string; deck: string; vectors: Record<string, number[][]> }> = JSON.parse(
  readFileSync(new URL('./s-parameter-jfet-noise-fixture.json', import.meta.url), 'utf8'),
);

// Self-authored MIT decks are embedded in the fixture, byte-identical to ngspice -b input.
// ngspice-47 a80f6e3e95d51534905b1f23410a951802666656:
// src/spicelib/devices/jfet/jfetnoi.c:83-125 (NLEV<3 thermal and N_GAIN flicker),
// src/spicelib/analysis/span.c:884 (SP invokes N_DENS/N_CALC),
// src/spicelib/analysis/nevalsrc.c:62-64,265-318 (SP N_GAIN injects zero).
// Captured with ngspice -b, set numdgt=16. Cy absolute floor 1e-28 A²/Hz;
// NF/NFmin absolute floor 1e-7 dB, Rn 1e-5 ohm for near-zero oracle values.

describe('level-1 JFET SP noise', () => {
  it.each(cases)('matches ngspice-47 for $name', async ({ deck, vectors }) => {
    const result = (await simulate(deck)).sParameters!;
    for (const prefix of ['S', 'Y', 'Z']) {
      for (const row of [1, 2]) for (const col of [1, 2]) {
        expect(result.vector(`${prefix}_${row}_${col}`).every(v => Number.isFinite(v.real) && Number.isFinite(v.imaginary))).toBe(true);
      }
    }
    for (const [name, expected] of Object.entries(vectors)) {
      const key = name.startsWith('CY') ? `Cy${name.slice(2)}` : name === 'NFMIN' ? 'NFmin' : name === 'RN' ? 'Rn' : name;
      for (const [i, value] of result.vector(key).entries()) {
        const floor = name.startsWith('CY') ? 1e-28 : name === 'RN' ? 1e-5 : 1e-7;
        for (const [actual, reference] of [[value.real, expected[i][0]], [value.imaginary, expected[i][1]]]) {
          expect(Math.abs(actual - reference), `${name}[${i}] ${actual} vs ${reference}`).toBeLessThanOrEqual(floor + 0.01 * Math.abs(reference));
        }
      }
    }
    for (let i = 0; i < 3; i++) {
      const a = result.vector('Cy_1_2')[i], b = result.vector('Cy_2_1')[i];
      expect(Math.abs(a.real - b.real)).toBeLessThan(1e-28);
      expect(Math.abs(a.imaginary + b.imaginary)).toBeLessThan(1e-28);
      expect(result.vector('Cy_1_1')[i].real).toBeGreaterThanOrEqual(0);
      expect(result.vector('Cy_2_2')[i].real).toBeGreaterThanOrEqual(0);
    }
    const again = (await simulate(deck)).sParameters!;
    expect(again.vector('Cy_2_2')).toEqual(result.vector('Cy_2_2'));
  });

  it.each(['level=2', 'rd=5', 'rs=5'])('rejects unsupported %s', async param => {
    await expect(simulate(cases[0].deck.replace('vto=-2', `${param} vto=-2`))).rejects.toThrow(InvalidCircuitError);
  });
});
