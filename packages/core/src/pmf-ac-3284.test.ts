import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from './simulate.js';

// MIT authored decks, ngspice-47 a80f6e3e95d51534905b1f23410a951802666656.
// Reproduce with spice-heavy python3 packages/core/src/pmf-ac-3284-oracle.py.
type Case = { model: string; bias: number; area: number; reverse: boolean; deck: string; sha256: string; rows: number[][] };
const cases = JSON.parse(readFileSync(new URL('./pmf-ac-3284.json', import.meta.url), 'utf8')) as Case[];
const complex = (v: { magnitude: number; phase: number }) => [v.magnitude * Math.cos(v.phase * Math.PI / 180), v.magnitude * Math.sin(v.phase * Math.PI / 180)];
const stats = (xs: number[]) => ({ count: xs.length, max: Math.max(...xs), rms: Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / xs.length) });

it.each(cases)('matches ngspice-47 AC $model bias=$bias area=$area reverse=$reverse', async c => {
  expect(createHash('sha256').update(c.deck).digest('hex')).toBe(c.sha256);
  const result = await simulate(c.deck);
  expect(result.dc).toBeDefined();
  const ac = result.ac!;
  const vectors = [ac.voltage('d'), ac.voltage('gi'), ac.current('vdd'), ac.current('vin'), ac.current('vss')];
  expect(ac.frequencies).toHaveLength(c.rows.length);
  const errors: number[] = [];
  vectors.forEach((vector, n) => {
    for (let part = 0; part < 2; part++) {
      const peak = Math.max(...c.rows.map(row => Math.abs(row[1 + n * 2 + part])));
      vector.forEach((value, i) => {
        expect(Number.isFinite(value.magnitude)).toBe(true);
        expect(ac.frequencies[i]).toBeCloseTo(c.rows[i][0], 4);
        const expected = c.rows[i][1 + n * 2 + part];
        const error = Math.abs(complex(value)[part] - expected);
        errors.push(error / Math.max(peak, 1e-30));
        expect(error, `vector ${n} part ${part} point ${i}`).toBeLessThanOrEqual(5e-4 * Math.abs(expected) + 1e-6 * peak);
      });
    }
  });
  const magnitude: number[] = [], phase: number[] = [], kcl: number[] = [];
  c.rows.forEach((row, i) => {
    const [re, im] = row.slice(1, 3);
    const expectedMagnitude = Math.hypot(re, im);
    magnitude.push(Math.abs(vectors[0][i].magnitude - expectedMagnitude) / expectedMagnitude);
    phase.push(Math.abs(((vectors[0][i].phase - Math.atan2(im, re) * 180 / Math.PI + 540) % 360) - 180));
    for (let part = 0; part < 2; part++) {
      const residual = Math.abs(vectors.slice(2).reduce((sum, vector) => sum + complex(vector[i])[part], 0));
      kcl.push(residual);
      expect(residual).toBeLessThanOrEqual(1e-12);
    }
  });
  console.info(JSON.stringify({ case: [c.model, c.bias, c.area, c.reverse], components: stats(errors), magnitude: stats(magnitude), phaseDegrees: stats(phase), kclAmps: stats(kcl) }));
});

it.each(['PMF', 'NMF'])('preserves %s omitted capacitance defaults and supports control-script AC', async model => {
  const deck = cases.find(c => c.model === model)!.deck.replace(' cgs=1p cgd=0.3p', '');
  const direct = (await simulate(deck)).ac!;
  const explicit = (await simulate(deck.replace(' pb=0.8', ' cgs=0 cgd=0 pb=0.8'))).ac!;
  const control = (await simulate(deck.replace('.op\n.ac dec 1 1e6 1e11', '.control\nac dec 1 1e6 1e11\n.endc'))).ac!;
  expect(direct.voltage('d').every(v => Number.isFinite(v.magnitude))).toBe(true);
  expect(direct.voltage('d')).toEqual(explicit.voltage('d'));
  expect(control.voltage('d')).toEqual(direct.voltage('d'));
});

it('keeps PMF pole-zero analysis rejected', async () => {
  const deck = cases[0].deck.replace('.op\n.ac dec 1 1e6 1e11', '.pz g 0 d 0 vol pz');
  await expect(simulate(deck)).rejects.toThrow(/PMF.*unsupported/i);
});
