import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

function assertManualOnly(source) {
  const triggers = parse(source)?.on;
  assert.ok(triggers && typeof triggers === 'object' && !Array.isArray(triggers), 'workflow triggers must be a mapping');
  assert.deepEqual(Object.keys(triggers), ['workflow_dispatch'], 'release must be triggered only by workflow_dispatch');
}

test('release workflow is manual-dispatch only', () => {
  assertManualOnly(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'));
});

test('trigger policy rejects automatic or missing events', () => {
  for (const source of [
    'on:\n  push:\n    branches: [main]\n',
    'on:\n  workflow_dispatch:\n  push:\n',
    'on: [workflow_dispatch, schedule]\n',
    'on:\n  workflow_dispatch:\n  schedule:\n    - cron: "0 0 * * *"\n',
    'on: {}\n',
  ]) {
    assert.throws(() => assertManualOnly(source));
  }
  assert.doesNotThrow(() => assertManualOnly('on:\n  workflow_dispatch:\n'));
});
