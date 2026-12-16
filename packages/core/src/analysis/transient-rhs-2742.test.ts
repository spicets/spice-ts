import { describe, expect, it, vi } from 'vitest';
import { parse } from '../parser/index.js';
import { MNAAssembler } from '../mna/assembler.js';
import { resolveOptions } from '../types.js';
import { attemptStep } from './transient-step.js';
import { SingularMatrixError } from '../errors.js';

describe('transient solve RHS ownership', () => {
  it('reuses one private RHS for at least 100 linear solves', () => {
    const compiled = parse('* RC\nV1 a 0 DC 5\nR1 a b 1k\nC1 b 0 1u\n.tran 1u 1m\n.end').compile();
    const assembler = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
    const ctx = { compiled, assembler, options: resolveOptions(undefined, 1e-3) };
    const attempt = { dt: 1e-6, time: 1e-6, prevSolution: new Float64Array(assembler.solution), prevB: undefined, gmin: 0, voltageLimit: 3.5 };
    const rhs = new Set<Float64Array>();
    let solves = 0;
    const getSolver = assembler.getSparseSolver.bind(assembler);
    const instrumented = new WeakSet<object>();
    vi.spyOn(assembler, 'getSparseSolver').mockImplementation(() => {
      const solver = getSolver();
      if (!instrumented.has(solver)) {
        instrumented.add(solver);
        const solve = solver.solve.bind(solver);
        vi.spyOn(solver, 'solve').mockImplementation((b, acceptOverflow) => {
          solves++;
          rhs.add(b);
          expect(b).not.toBe(assembler.b);
          const before = Array.from(assembler.b);
          const result = solve(b, acceptOverflow);
          expect(Array.from(assembler.b)).toEqual(before);
          return result;
        });
      }
      return solver;
    });
    for (let i = 0; i < 100; i++) expect(attemptStep(ctx, attempt).ok).toBe(true);
    expect(solves).toBeGreaterThanOrEqual(100);
    expect(rhs.size, `${solves} solves used ${rhs.size} RHS buffers`).toBe(1);
  });

  it('retains success and failure vectors across interleaved circuit sizes', () => {
    function setup(extra: string) {
      const compiled = parse(`* RC\nV1 a 0 5\nR1 a b 1k\nC1 b 0 1u\n${extra}\n.tran 1u 1m\n.end`).compile();
      const assembler = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
      return { compiled, assembler, options: resolveOptions(undefined, 1e-3) };
    }
    const a = setup('');
    const b = setup('R2 b c 1k\nD1 c 0 DM\n.model DM D(IS=1e-14)');
    const attempt = (solution: Float64Array) => ({ dt: 1e-6, time: 1e-6, prevSolution: new Float64Array(solution), prevB: undefined, gmin: 1e-12, voltageLimit: 3.5 });
    const first = attemptStep(a, attempt(a.assembler.solution));
    const nonlinear = attemptStep(b, attempt(b.assembler.solution));
    expect(first.ok).toBe(true);
    expect(nonlinear.ok).toBe(true);
    if (!first.ok || !nonlinear.ok) throw new Error('expected successful steps');
    const failed = attemptStep({ ...b, options: { ...b.options, maxTransientIterations: 0 } }, attempt(b.assembler.solution));
    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('expected failed step');
    const saved = [first.solution, nonlinear.solution, failed.lastSolution, failed.prevIterSolution].map(v => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex'));
    for (let i = 0; i < 10; i++) {
      expect(attemptStep(a, attempt(a.assembler.solution)).ok).toBe(true);
      expect(attemptStep(b, attempt(b.assembler.solution)).ok).toBe(true);
    }
    expect([first.solution, nonlinear.solution, failed.lastSolution, failed.prevIterSolution].map(v => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex'))).toEqual(saved);
  });

  it('keeps scratch private across reentrant solves and recovers after failures', () => {
    const compiled = parse('* RC\nV1 a 0 5\nR1 a b 1k\nC1 b 0 1u\n.tran 1u 1m\n.end').compile();
    const assembler = new MNAAssembler(compiled.nodeCount, compiled.branchCount);
    const ctx = { compiled, assembler, options: resolveOptions(undefined, 1e-3) };
    const attempt = { dt: 1e-6, time: 1e-6, prevSolution: new Float64Array(assembler.solution), prevB: undefined, gmin: 1e-12, voltageLimit: 3.5 };
    expect(attemptStep(ctx, attempt).ok).toBe(true);
    const solver = assembler.getSparseSolver();
    const solve = solver.solve.bind(solver);
    let active = false;
    let nested = false;
    vi.spyOn(solver, 'solve').mockImplementation((rhs, accept) => {
      if (active) return solve(rhs, accept);
      const result = solve(rhs, accept);
      const before = Array.from(result);
      active = true;
      const inner = attemptStep(ctx, attempt);
      active = false;
      expect(inner.ok).toBe(true);
      expect(Array.from(result)).toEqual(before);
      nested = true;
      return result;
    });
    expect(attemptStep(ctx, attempt).ok).toBe(true);
    expect(nested).toBe(true);
    vi.mocked(solver.solve).mockImplementationOnce(() => { throw SingularMatrixError.atPivot(0); });
    const singular = attemptStep(ctx, attempt);
    expect(singular.ok).toBe(false);
    vi.mocked(solver.solve).mockImplementationOnce(rhs => { rhs.fill(NaN); return rhs; });
    const nonfinite = attemptStep(ctx, attempt);
    expect(nonfinite.ok).toBe(false);
    if (singular.ok || nonfinite.ok) throw new Error('expected failures');
    const vectors = [singular.lastSolution, singular.prevIterSolution, nonfinite.lastSolution, nonfinite.prevIterSolution];
    const bytes = vectors.map(v => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex'));
    expect(attemptStep(ctx, attempt).ok).toBe(true);
    expect(vectors.map(v => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex'))).toEqual(bytes);
  });
});
