import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { MOSFET } from '../devices/mosfet.js';

const original = readFileSync(new URL('../../../../benchmarks/corpus/corpus-r/fixtures/xyce/Netlists/Certification_Tests/ISSUE_239/mos1_test2.cir', import.meta.url), 'utf8');
const deck = (seed: number) => original.replace('\n', `\n.options seed=${seed}\n`);
const geometry = (text: string, name = 'mp1') => {
  const mp1 = parse(text).compile().devices.find(device => device.name.toLowerCase() === name);
  expect(mp1).toBeInstanceOf(MOSFET);
  return (mp1 as MOSFET).params;
};

describe('seeded MOS1 instance parameter draw (#1780)', () => {
  // ngspice-47: ngspice -n -b <execution-deck-with-control.cir>, twice per seed.
  // Control before .end: set numdgt=17; op; print @mp1[l] @mp1[w].
  // Seed policy: insert .options seed=N after title for both engines. Xyce r-12
  // original SHA-256 c0c2c3e556207b17c862ea7d8999f9acf9ee8b10327d57d55825b6089f32b300.
  // ngspice 3ef069fb src/frontend/numparam/xpressn.c:45-86: agauss divides
  // variation by sigma; src/maths/misc/randnumb.c gauss1 uses uncached draws.
  it('pins the original and symmetric seed=1 execution bytes', () => {
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    expect(hash(original)).toBe('c0c2c3e556207b17c862ea7d8999f9acf9ee8b10327d57d55825b6089f32b300');
    expect(hash(deck(1))).toBe('cf294141fa671350473a271493392b4c125d7fb634719aaffac0a1ce5f331c6b');
  });
  it.each([[1, 4.77678581510198494e-6], [2, 5.18368903324457351e-6], [55, 5.56221566049413989e-6]])(
    'matches ngspice L/W with seed %i', (seed, length) => {
      const params = geometry(deck(seed));
      expect(Math.abs(params.L / length - 1)).toBeLessThan(1e-12);
      expect(Math.abs(params.W / 2.7e-4 - 1)).toBeLessThan(1e-12);
    },
  );

  it('uses the second independent Gaussian draw in instance order', () => {
    const ordered = deck(1).replace('l=5 w=175', "l='agauss(5,0.5,1)' w=175");
    expect(Math.abs(geometry(ordered, 'mn1').L / 4.77678581510198494e-6 - 1)).toBeLessThan(1e-12);
    expect(Math.abs(geometry(ordered).L / 4.54730087686606818e-6 - 1)).toBeLessThan(1e-12);
  });

  it('divides absolute variation by sigma before scaling once', () => {
    const half = deck(1).replace('agauss(5,0.5,1)', 'agauss(5,0.5,2)');
    const length = geometry(half).L;
    expect(Math.abs(length / 4.88839290755099267e-6 - 1)).toBeLessThan(1e-12);
    expect(length).toBeCloseTo((5e-6 + geometry(deck(1)).L) / 2, 17);
  });

  it('isolates repeated parses after another seed', () => {
    const first = geometry(deck(1)).L;
    geometry(deck(55));
    expect(geometry(deck(1)).L).toBe(first);
  });
});
