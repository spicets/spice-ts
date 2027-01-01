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
    expect(solver.pivotReuseFactorizations).toBe(1);
  });

  it.each(['natural', 'amd'] as const)('solves a coupled extreme system and reuses its L factors with %s ordering', (ordering) => {
    const g = new SparseMatrix(2), c = new SparseMatrix(2);
    for (const [row, col, value] of [[0, 0, 1e308], [0, 1, 1e307], [1, 0, 5e307], [1, 1, 1e308]]) {
      g.add(row, col, value);
      c.add(row, col, value);
    }
    const gc = toCsc(g).csc, cc = toCsc(c).csc;
    const solver = new ComplexSparseSolver({ ordering });
    solver.analyzePattern(gc, cc);
    for (let pass = 0; pass < 2; pass++) {
      solver.factorize(gc, cc, 1);
      const [re, im] = solver.solve(new Float64Array([5.5e307, 7.5e307]), new Float64Array([5.5e307, 7.5e307]));
      for (let i = 0; i < 2; i++) {
        expect(Math.abs(re[i] - 0.5)).toBeLessThan(1e-14);
        expect(Math.abs(im[i])).toBeLessThan(1e-14);
      }
    }
    expect(solver.pivotReuseFactorizations).toBe(1);
  });

  it.each([
    [1e308, 6e307], [6e307, 1e308], [-1e308, 6e307], [6e307, -1e308],
  ])('divides signed dominant components %s + j%s', (real, imaginary) => {
    const g = new SparseMatrix(1), c = new SparseMatrix(1);
    g.add(0, 0, real); c.add(0, 0, imaginary);
    const gc = toCsc(g).csc, cc = toCsc(c).csc;
    const solver = new ComplexSparseSolver();
    solver.analyzePattern(gc, cc);
    solver.factorize(gc, cc, 1);
    const [re, im] = solver.solve(new Float64Array([real]), new Float64Array([imaginary]));
    expect(Math.abs(re[0] - 1)).toBeLessThan(1e-14);
    expect(Math.abs(im[0])).toBeLessThan(1e-14);
  });

  it('handles an overflowing numerator with finite denominator', () => {
    const g = new SparseMatrix(1), c = new SparseMatrix(1);
    g.add(0, 0, 1e308); c.add(0, 0, 2e307);
    const gc = toCsc(g).csc, cc = toCsc(c).csc;
    const solver = new ComplexSparseSolver();
    solver.analyzePattern(gc, cc); solver.factorize(gc, cc, 1);
    const [re, im] = solver.solve(new Float64Array([1.7e308]), new Float64Array([1e308]));
    expect(Math.abs(re[0] - 95 / 52)).toBeLessThan(1e-14);
    expect(Math.abs(im[0] - 33 / 52)).toBeLessThan(1e-14);
  });
});
