import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('node:child_process');
  vi.doUnmock('node:fs');
  vi.resetModules();
});

async function captureReference(changed: 'frequency' | 'signal' | 'signal-imaginary' | 'real-frequency') {
  let calls = 0;
  let output = '';
  vi.doMock('node:child_process', () => ({
    execFileSync: (_command: string, args: string[], options: { cwd?: string }) => {
      if (args[0] === '--version') return 'ngspice-47';
      const repeat = calls++ % 2;
      const real = changed === 'real-frequency' && repeat ? 2 : 1;
      const imaginary = changed === 'frequency' ? repeat + 4 : 4;
      const signal = changed === 'signal' && repeat ? 3 : 2;
      const signalImaginary = changed === 'signal-imaginary' && repeat ? 6 : 5;
      writeFileSync(join(options.cwd!, 'wave.raw'), `Title: test\nVariables:\n 0 frequency frequency\n 1 v(out) voltage\nValues:\n 0 ${real},${imaginary}\n ${signal},${signalImaginary}\n`);
      return '';
    },
  }));
  vi.doMock('node:fs', async importOriginal => {
    const fs = await importOriginal<typeof import('node:fs')>();
    return { ...fs, writeFileSync: (path: Parameters<typeof fs.writeFileSync>[0], data: Parameters<typeof fs.writeFileSync>[1]) => {
      if (path instanceof URL) output = String(data);
      else fs.writeFileSync(path, data);
    } };
  });
  await import('./bsim3v3-acm3-ac-reference.js');
  return JSON.parse(output) as { cases: { samples: Record<string, number[]>[] }[] };
}

describe('BSIM3 ACM3 AC reference generation', () => {
  it('ignores indeterminate imaginary frequency in both runs and output', async () => {
    const reference = await captureReference('frequency');
    expect(reference.cases).toHaveLength(128);
    for (const c of reference.cases) expect(c.samples).toEqual([{ frequency: [1, 0], 'v(out)': [2, 5] }]);
  });

  it.each(['signal', 'signal-imaginary', 'real-frequency'] as const)('rejects differing %s values', async changed => {
    await expect(captureReference(changed)).rejects.toThrow('native runs differ');
  });
});
