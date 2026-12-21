import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpiceEngine, type WorkerLike } from './index.js';

const request = {
  apiVersion: '1' as const,
  input: { format: 'spice' as const, source: 'V1 out 0 1\nR1 out 0 1k\n.op' },
  options: { limits: { maxWallTimeMs: 20 } },
};

afterEach(() => vi.useRealTimers());

describe('bounded worker shutdown', () => {
  it('returns a cleanup failure after a timed-out worker never terminates', async () => {
    let listeners = 0;
    const worker: WorkerLike = {
      postMessage() {},
      onMessage() { listeners++; return () => { listeners--; }; },
      onError() { listeners++; return () => { listeners--; }; },
      onExit() { listeners++; return () => { listeners--; }; },
      terminate: () => new Promise<number>(() => {}),
    };
    const engine = await createSpiceEngine({ backend: 'spice-ts-js', workerFactory: () => worker });
    vi.useFakeTimers();
    let result: Awaited<ReturnType<typeof engine.simulate>> | undefined;
    const simulation = engine.simulate(request, { requestId: 'stuck' }).then(value => { result = value; });
    await vi.advanceTimersByTimeAsync(20 + 1000);
    expect(result).toMatchObject({ ok: false, error: { code: 'BACKEND_UNAVAILABLE', message: 'The module worker could not be terminated' } });
    expect(listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await simulation;
    await expect(engine.close()).rejects.toThrow('terminated');
  });
});
