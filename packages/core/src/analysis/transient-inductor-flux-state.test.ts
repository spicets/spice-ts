import { describe, expect, it, vi } from 'vitest';
import { parse } from '../parser/index.js';
import { resolveOptions } from '../types.js';
import { Inductor } from '../devices/inductor.js';
import * as stepping from './transient-step.js';
import { createDriverFromCompiled } from './transient-driver.js';

describe('accepted inductor flux state', () => {
  it('survives repeated reads and rejected trials and resets with the simulation', () => {
    const compiled = parse('RL\nV1 in 0 1\nR1 in n 1k\nL1 n 0 100m m=2\n.tran 100u 2m\n.end').compile();
    const inductor = compiled.devices.find(device => device instanceof Inductor)!;
    let rejectedFlux: number | undefined;
    const driver = createDriverFromCompiled(compiled, resolveOptions({}, 2e-3), {
      stopTime: 2e-3, timestep: 1e-4, maxTimestep: 4e-5, savedInductorFlux: ['l1'],
      onReject: () => { rejectedFlux = driver.acceptedInductorFlux().get(inductor); },
    });
    const value = () => driver.acceptedInductorFlux().get(inductor);
    expect(value()).toBe(0);
    expect(value()).toBe(0);
    const attempt = vi.spyOn(stepping, 'attemptStep').mockReturnValueOnce({
      ok: false, reason: 'nr-divergence', iterations: 100, oscillated: false,
      lastSolution: new Float64Array(), prevIterSolution: new Float64Array(),
    });
    try {
      driver.advanceSolution();
      expect(rejectedFlux).toBe(0);
      expect(value()).toBeCloseTo(50e-6, 12);
      expect(value()).toBeCloseTo(50e-6, 12);
      driver.reset();
      expect(value()).toBe(0);
    } finally {
      attempt.mockRestore();
      driver.dispose();
    }
  });
});
