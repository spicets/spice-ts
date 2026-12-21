import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpiceEngine, type WorkerLike } from './index.js';

const request = {
  apiVersion: '1' as const,
  input: { format: 'spice' as const, source: 'V1 out 0 1\nR1 out 0 1k\n.op' },
  options: { limits: { maxWallTimeMs: 20 } },
};

afterEach(() => vi.useRealTimers());

describe('bounded worker shutdown', () => {
  it.each([1, 2, 3])('returns a cleanup failure after a timed-out worker never terminates, run %i', async () => {
    let listeners = 0;
    let starts = 0;
    const worker: WorkerLike = {
      postMessage() {},
      onMessage() { listeners++; return () => { listeners--; }; },
      onError() { listeners++; return () => { listeners--; }; },
      onExit() { listeners++; return () => { listeners--; }; },
      terminate: () => new Promise<number>(() => {}),
    };
    const engine = await createSpiceEngine({ backend: 'spice-ts-js', workerFactory: () => { starts++; return worker; } });
    vi.useFakeTimers();
    let result: Awaited<ReturnType<typeof engine.simulate>> | undefined;
    const simulation = engine.simulate(request, { requestId: 'stuck' }).then(value => { result = value; });
    await vi.advanceTimersByTimeAsync(20 + 999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toMatchObject({ ok: false, error: { code: 'BACKEND_UNAVAILABLE', message: 'The module worker could not be terminated' } });
    expect(listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await simulation;
    expect(await engine.cancel('stuck')).toEqual({ requestId: 'stuck', status: 'not-found' });
    const next = await engine.simulate(request, { requestId: 'stuck' });
    expect(next).toEqual(result);
    expect(starts).toBe(1);
    await expect(engine.close()).rejects.toThrow('terminated');
    await expect(engine.close()).rejects.toThrow('terminated');
  });

  it.each(['resolve', 'reject'] as const)('waits for asynchronous termination before the grace ends: %s', async outcome => {
    let settle!: (value: number) => void;
    let reject!: (error: Error) => void;
    const termination = new Promise<number>((resolve, fail) => { settle = resolve; reject = fail; });
    const engine = await createSpiceEngine({ backend: 'spice-ts-js', workerFactory: () => ({
      postMessage() {}, onMessage: () => () => {}, onError: () => () => {}, terminate: () => termination,
    }) });
    vi.useFakeTimers();
    let result: Awaited<ReturnType<typeof engine.simulate>> | undefined;
    const simulation = engine.simulate(request, { requestId: 'async' }).then(value => { result = value; });
    await vi.advanceTimersByTimeAsync(520);
    expect(result).toBeUndefined();
    if (outcome === 'resolve') settle(0); else reject(new Error('failed'));
    await simulation;
    expect(result).toMatchObject({ ok: false, error: { code: outcome === 'resolve' ? 'RESOURCE_LIMIT' : 'BACKEND_UNAVAILABLE' } });
    expect(vi.getTimerCount()).toBe(0);
    if (outcome === 'resolve') await engine.close();
    else await expect(engine.close()).rejects.toThrow('terminated');
  });

  it.each(['resolve', 'reject'] as const)('bounds close and keeps failure after late termination %s', async outcome => {
    let settle!: (value: number) => void;
    let reject!: (error: Error) => void;
    const termination = new Promise<number>((resolve, fail) => { settle = resolve; reject = fail; });
    const engine = await createSpiceEngine({ backend: 'spice-ts-js', workerFactory: () => ({
      postMessage() {}, onMessage: () => () => {}, onError: () => () => {}, terminate: () => termination,
    }) });
    vi.useFakeTimers();
    const simulation = engine.simulate(request, { requestId: 'close' });
    await vi.advanceTimersByTimeAsync(0);
    const closing = engine.close();
    const closeCheck = expect(closing).rejects.toThrow('terminated');
    await vi.advanceTimersByTimeAsync(1000);
    await closeCheck;
    const result = await simulation;
    expect(result).toMatchObject({ ok: false, error: { code: 'BACKEND_UNAVAILABLE', message: 'The module worker could not be terminated' } });
    if (outcome === 'resolve') settle(0); else reject(new Error('late failure'));
    await vi.advanceTimersByTimeAsync(0);
    await expect(engine.close()).rejects.toThrow('terminated');
    expect(vi.getTimerCount()).toBe(0);
  });
});
