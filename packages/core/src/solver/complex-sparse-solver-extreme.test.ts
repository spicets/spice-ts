import { describe, expect, it } from 'vitest';
import { SparseMatrix } from './sparse-matrix.js';
import { toCsc } from './csc-matrix.js';
import { ComplexSparseSolver } from './complex-sparse-solver.js';

describe('complex sparse division at extreme finite scales', () => {
  it.each(['natural', 'amd'] as const)('solves equal large components with %s ordering, including pivot reuse', (ordering) => {
    const g = new SparseMatrix(1);
    const c = new SparseMatrix(1);
    g.add(0, 0, 1e308);
    c.add(0, 0, 1e308);
    const gc = toCsc(g).csc, cc = toCsc(c).csc;
    const solver = new ComplexSparseSolver({ ordering });
    solver.analyzePattern(gc, cc);
    for (let pass = 0; pass < 2; pass++) {
      solver.factorize(gc, cc, 1);
      const [re, im] = solver.solve(new Float64Array([1e308]), new Float64Array([1e308]));
      expect(re[0]).toBeCloseTo(1, 14);
      expect(im[0]).toBeCloseTo(0, 14);
    }
  });
});
