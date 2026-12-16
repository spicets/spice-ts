import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizePackages, validateResult, rotatedOrder } from './phase-comparison.js';

test('normalizes both versions into equivalent module package layouts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-layout-test-'));
  try {
    for (const [name, version] of [['old', '0.3.0'], ['new', '0.4.0']]) {
      mkdirSync(join(dir, name, 'dist'), { recursive: true });
      writeFileSync(join(dir, name, 'dist/index.js'), 'export const value = 1;');
      writeFileSync(join(dir, name, 'package.json'), JSON.stringify({ name: '@spice-ts/core', version, type: 'module' }));
    }
    const result = normalizePackages(join(dir, 'old'), join(dir, 'new'), join(dir, 'scratch'));
    for (const path of [result.baseline, result.candidate]) {
      assert.match(path, /node_modules\/@spice-ts\/core\/dist\/index\.js$/);
      assert.equal(JSON.parse(readFileSync(join(path, '../../package.json'), 'utf8')).type, 'module');
    }
    assert.equal(result.baseline.replace('/baseline/', '/candidate/'), result.candidate);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rotates all three labels and refuses a changed candidate hash', () => {
  assert.deepEqual(rotatedOrder(0), ['baseline', 'candidate', 'tsx']);
  assert.deepEqual(rotatedOrder(1), ['candidate', 'tsx', 'baseline']);
  assert.deepEqual(rotatedOrder(2), ['tsx', 'baseline', 'candidate']);
  assert.throws(() => validateResult({ status: 'success' }, 'not-the-hash'), /hash mismatch/);
});
