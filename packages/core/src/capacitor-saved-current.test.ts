import { describe, expect, it, vi } from 'vitest';
import { simulate } from './simulate.js';
import { parse } from './parser/index.js';
import { resolveOptions } from './types.js';
import { Capacitor } from './devices/capacitor.js';
import { createDriverFromCompiled } from './analysis/transient-driver.js';
import * as stepping from './analysis/transient-step.js';

// Self-authored RC charging/discharging deck, freely reusable.
describe('capacitor saved current', () => {
  it('records an explicitly saved capacitor current at each transient point', async () => {
    const result = await simulate(`RC transient
V1 in 0 PWL(0 0 1m 1 2m 0)
R1 in n 1k
C1 n 0 1u
.save @c1[i]
.tran 100u 2m
.control
run
.endc
.end`);
    const tran = result.control!.runs[0].result.transient!;
    const current = tran.deviceVectors.get('@c1[i]')!;
    expect(current).toHaveLength(tran.time.length);
    expect([...current].every(Number.isFinite)).toBe(true);
    expect(Math.max(...current)).toBeGreaterThan(0);
    expect(Math.min(...current)).toBeLessThan(0);
  });

  it('automatic saving matches the explicit save on the same deck', async () => {
    const deck = `RC transient
V1 in 0 PWL(0 0 1m 1 2m 0)
R1 in n 1k
C1 n 0 1u
.save @c1[i]
.tran 100u 2m
.control
run
.endc
.end`;
    const explicit = (await simulate(deck)).control!.runs[0].result.transient!;
    const automatic = (await simulate(deck, { savecurrents: true })).control!.runs[0].result.transient!;
    expect(automatic.time).toEqual(explicit.time);
    expect([...automatic.deviceVectors.get('@c1[i]')!]).toEqual([...explicit.deviceVectors.get('@c1[i]')!]);
  });

  it.each(['trap', 'gear', 'euler'])('records accepted %s currents satisfying KCL', async method => {
    const result = await simulate(`RC transient
.option savecurrents
V1 in 0 PWL(0 0 1m 1 2m 0)
R1 in n 1k
C1 n 0 1u
.tran 100u 2m
.end`, { integrationMethod: method === 'trap' ? 'trapezoidal' : method === 'gear' ? 'gear2' : 'euler' });
    const tran = result.transient!;
    const current = tran.deviceVectors.get('@c1[i]')!;
    expect(current).toHaveLength(tran.time.length);
    current.forEach((value, i) => {
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value + tran.current('V1')[i])).toBeLessThan(1e-10);
    });
    expect(Math.max(...current)).toBeGreaterThan(0);
    expect(Math.min(...current)).toBeLessThan(0);
  });

  it('scales parallel capacitance and saves UIC discharge', async () => {
    const result = await simulate(`initial charge
.option savecurrents
R1 n 0 1k
C1 n 0 1u m=2 ic=1
.tran 100u 1m uic
.end`);
    const tran = result.transient!;
    const current = tran.deviceVectors.get('@c1[i]')!;
    expect(tran.time[0]).toBeGreaterThan(0);
    expect(current[0]).toBeLessThan(0);
    current.forEach((value, i) => expect(Math.abs(value + tran.voltage('n')[i] / 1000)).toBeLessThan(1e-10));
    const equivalent = (await simulate(`initial charge
.option savecurrents
R1 n 0 1k
C1 n 0 2u ic=1
.tran 100u 1m uic
.end`)).transient!;
    expect(equivalent.time).toEqual(tran.time);
    expect([...equivalent.deviceVectors.get('@c1[i]')!]).toEqual([...current]);
  });

  it.each(['.op', '.dc V1 0 2 1', '.tran 10u 100u'])('propagates direct explicit saves for %s', async analysis => {
    const result = await simulate(`direct save\nV1 n 0 1\nC1 n 0 1u\n.save all\n+ @C1[i]\n${analysis}\n.end`);
    const values = (result.dc ?? result.dcSweep ?? result.transient)!.deviceVectors.get('@c1[i]');
    expect(values).toBeDefined();
    expect([...values!].every(Number.isFinite)).toBe(true);
  });

  it('retains the saved OP device current after another operating point', async () => {
    const result = await simulate(`historical op\nV1 n 0 1\nR1 n 0 1k\nC1 n 0 1u\n.save @r1[i] @c1[i]\n.control\nop\nalter R1 2k\nop\nsetplot new\necho $&op1.@r1[i] $&op1.@c1[i]\n.endc\n.end`);
    expect(result.control!.output[0].split(/\s+/).map(Number)).toEqual([0.001, 0]);
  });

  it('saves zero current in OP and DC', async () => {
    const base = 'zero current\n.option savecurrents\nV1 n 0 1\nC1 n 0 1u\n';
    const op = await simulate(`${base}.op\n.end`);
    expect([...op.dc!.deviceVectors.get('@c1[i]')!]).toEqual([0]);
    const dc = await simulate(`${base}.dc V1 0 2 1\n.end`);
    expect([...dc.dcSweep!.deviceVectors.get('@c1[i]')!]).toEqual([0, 0, 0]);
  });

  it('does not expose current from a rejected trial', () => {
    const compiled = parse('rollback\nV1 in 0 PWL(0 0 1m 1)\nR1 in n 1k\nC1 n 0 1u\n.tran 10u 1m\n.end').compile();
    const capacitor = compiled.devices.find(device => device instanceof Capacitor) as Capacitor;
    let observed: number | undefined;
    const driver = createDriverFromCompiled(compiled, resolveOptions({}, 1e-3), {
      stopTime: 1e-3, timestep: 1e-5, maxTimestep: 1e-5,
      onReject: () => { observed = driver.capacitorCurrent(capacitor); },
    });
    driver.advanceSolution();
    const accepted = driver.capacitorCurrent(capacitor);
    const attempt = vi.spyOn(stepping, 'attemptStep').mockReturnValueOnce({
      ok: false, reason: 'nr-divergence', iterations: 100, oscillated: false,
      lastSolution: new Float64Array(), prevIterSolution: new Float64Array(),
    });
    try {
      driver.advanceSolution();
      expect(observed).toBe(accepted);
      expect(Number.isFinite(driver.capacitorCurrent(capacitor))).toBe(true);
    } finally {
      attempt.mockRestore();
      driver.dispose();
    }
  });
});
