// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';

const samples = vi.hoisted(() => ({ actual: 1, expected: 1 }));
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { writeFileSync } = await import('node:fs');
  return { ...original, spawnSync: (_command: string, args: string[]) => {
    if (args[0] === '--version') return { status: 0, stdout: 'ngspice-47', stderr: '' };
    writeFileSync(args[2], 'mock raw');
    return { status: 0, stdout: '', stderr: '' };
  } };
});
vi.mock('../simulate.js', () => ({ simulate: async () => ({ dc: { voltage: () => samples.actual } }) }));
vi.mock('../../../../benchmarks/comparison-harness.js', () => ({
  parseNgspiceRaw: () => [{ signals: { 'v(out)': [{ re: samples.expected }] } }],
}));

describe('TABLE benchmark check', () => {
  const originalArgs = process.argv;
  const originalExitCode = process.exitCode;
  afterEach(() => {
    process.argv = originalArgs;
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
  });

  it.each([
    ['non-finite simulator sample', Number.NaN, 1],
    ['infinite simulator sample', Infinity, 1],
    ['NaN reference sample', 1, Number.NaN],
    ['non-finite reference sample', 1, Infinity],
    ['overflowed error', Number.MAX_VALUE, -Number.MAX_VALUE],
  ])('fails for %s', async (_label, actual, expected) => {
    samples.actual = actual;
    samples.expected = expected;
    process.argv = [...originalArgs, '--check'];
    process.exitCode = 0;
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.resetModules();
    const benchmark = fileURLToPath(new URL('../../../../benchmarks/table-native-literals/compare.ts', import.meta.url));
    await import(benchmark);
    await vi.waitFor(() => expect(output).toHaveBeenCalled());
    expect(process.exitCode).toBe(1);
    const report = JSON.parse(String(output.mock.calls[0][0]));
    expect(report.cases.every((entry: { failure: string | null }) => entry.failure !== null)).toBe(true);
  });
});
