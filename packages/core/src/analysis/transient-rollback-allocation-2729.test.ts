import { expect, it, vi } from 'vitest';
import { parse } from '../parser/index.js';
import { resolveOptions } from '../types.js';
import { ProtocolExecutionGuard } from '../protocol/execution-guard.js';
import { createDriverFromCompiled } from './transient-driver.js';
import * as stepping from './transient-step.js';

function rc(guard?: ProtocolExecutionGuard, onReject?: () => void) {
  const compiled = parse(`Rollback RC
V1 in 0 DC 1
R1 in out 1k
C1 out 0 1n
.tran 1n 1u`).compile();
  return createDriverFromCompiled(compiled, resolveOptions({}, 1e-6), {
    stopTime: 1e-6, timestep: 1e-9, maxTimestep: 1e-9, guard, onReject,
  });
}

it('reuses one independent rollback vector per simulation across accepted steps', () => {
  const first = rc();
  const second = rc();
  const seen: Float64Array[][] = [[], []];
  let lane = 0;
  const original = stepping.attemptStep;
  const spy = vi.spyOn(stepping, 'attemptStep').mockImplementation((context, attempt) => {
    seen[lane].push(attempt.prevSolution);
    return original(context, attempt);
  });
  try {
    for (let i = 0; i < 120; i++) {
      lane = 0; first.advance();
      lane = 1; second.advance();
    }
    expect(first.convergence.transient.acceptedSteps).toBeGreaterThanOrEqual(100);
    expect(second.convergence.transient.acceptedSteps).toBeGreaterThanOrEqual(100);
    const buffers = seen.map(entries => new Set(entries));
    expect(buffers.map(entries => entries.size)).toEqual([1, 1]);
    expect(seen[0][0]).not.toBe(seen[1][0]);
    expect(first.currentSolution().byteLength).toBe(24);
    expect(seen.map(entries => [...new Set(entries)].reduce((bytes, vector) => bytes + vector.byteLength, 0)))
      .toEqual([24, 24]);
  } finally {
    spy.mockRestore();
    first.dispose(); second.dispose();
  }
});

it('retains the snapshot after an interrupted advance, reset, and continued stepping', () => {
  const sim = rc();
  const original = stepping.attemptStep;
  const seen: Float64Array[] = [];
  const spy = vi.spyOn(stepping, 'attemptStep').mockImplementation((context, attempt) => {
    seen.push(attempt.prevSolution);
    return original(context, attempt);
  });
  try {
    sim.advance();
    const saved = sim.peekInitialStep();
    spy.mockImplementationOnce(() => { throw new Error('interrupted'); });
    expect(() => sim.advance()).toThrow('interrupted');
    expect(sim.peekInitialStep()).toEqual(saved);
    sim.advance();
    sim.reset();
    sim.advance();
    expect(new Set(seen).size).toBe(1);
    sim.dispose();
    expect(() => sim.advance()).toThrow('disposed');
  } finally { spy.mockRestore(); sim.dispose(); }
});

it('reuses the buffer after cancellation when stepping resumes', () => {
  const signal = { aborted: false };
  const guard = new ProtocolExecutionGuard({}, { signal });
  const sim = rc(guard);
  const original = stepping.attemptStep;
  const snapshots: Float64Array[] = [];
  const spy = vi.spyOn(stepping, 'attemptStep').mockImplementation((context, attempt) => {
    snapshots.push(attempt.prevSolution);
    return original(context, attempt);
  });
  try {
    sim.advance();
    signal.aborted = true;
    expect(() => sim.advance()).toThrow('cancelled');
    signal.aborted = false;
    sim.advance();
    expect(new Set(snapshots).size).toBe(1);
  } finally { spy.mockRestore(); sim.dispose(); }
});

it('keeps an outer rollback snapshot intact across a nested rejection callback', () => {
  let sim: ReturnType<typeof rc>;
  let nested = false;
  sim = rc(undefined, () => { if (!nested) { nested = true; sim.advance(); } });
  const original = stepping.attemptStep;
  const snapshots: Float64Array[] = [];
  const copies: number[][] = [];
  const spy = vi.spyOn(stepping, 'attemptStep').mockImplementation((context, attempt) => {
    snapshots.push(attempt.prevSolution);
    copies.push(Array.from(attempt.prevSolution));
    if (snapshots.length === 1) return {
      ok: false, reason: 'nr-divergence', iterations: 1, oscillated: false,
      lastSolution: new Float64Array(), prevIterSolution: new Float64Array(),
    };
    return original(context, attempt);
  });
  try {
    sim.advance();
    expect(nested).toBe(true);
    expect(snapshots[0]).not.toBe(snapshots[1]);
    expect(Array.from(snapshots[0])).toEqual(copies[0]);
    sim.advance();
  } finally { spy.mockRestore(); sim.dispose(); }
});
