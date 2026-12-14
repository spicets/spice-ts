import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps the built step-worker runtime lazy in fresh processes', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const output = execFileSync(process.execPath, ['--test', 'packages/core/lazy-step-workers-artifact.test.mjs'], {
    cwd: root, encoding: 'utf8', timeout: 30000,
  });
  expect(output).toContain('# fail 0');
}, 35000);
