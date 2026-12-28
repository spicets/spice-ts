import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

test('measured corpus-r uses the pinned macOS arm64 oracle environment', () => {
  const workflow = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  const job = workflow.jobs['corpus-r-measured-samples'];
  assert.equal(job['runs-on'], 'macos-26');
  assert.equal(job.if, undefined);
  assert.equal(job['continue-on-error'], undefined);
  assert.ok(job.steps.some((step) => step.uses?.startsWith('actions/setup-node@') && step.with?.['node-version'] === 22));
  const install = job.steps.find((step) => step.name === 'Install ngspice-47');
  assert.match(install.run, /https:\/\/downloads\.sourceforge\.net\/project\/ngspice\/ng-spice-rework\/47\/ngspice-47\.tar\.gz/);
  assert.match(install.run, /894e649651f1838a14095e5a5439e7d3aa63e87ede14d283173fda4fcdef675f/);
  assert.match(install.run, /ngspice --version/);
  const measured = job.steps.find((step) => step.name === 'Measured corpus-r sampled input regressions');
  assert.equal(measured.run, 'pnpm exec tsx --test benchmarks/corpus/corpus-r/seed-execution.test.ts');
  assert.equal(measured.if, undefined);
  assert.equal(measured['continue-on-error'], undefined);
  assert.ok(job.steps.some((step) => step.run === 'node --test scripts/corpus-r-workflow.test.mjs'));
});
