import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';

// Smoke test for issue #410: the differential-noise comparison script must run end to end
// against ngspice and emit its JSON receipt instead of crashing silently.
const hasNgspice = (() => {
  try {
    execFileSync('ngspice', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('differential-noise compare.ts smoke', () => {
  it('fails when the unsupported JFET series-resistance simulation unexpectedly succeeds', { skip: !hasNgspice && 'ngspice not installed' }, () => {
    const sourcePath = resolve('benchmarks/differential-noise/compare.ts');
    const copyPath = resolve(`benchmarks/differential-noise/.compare-${randomUUID()}.ts`);
    const source = readFileSync(sourcePath, 'utf8');
    const call = 'await simulate(`* ${testCase.form}\\n${testCase.deck}`);';
    assert.ok(source.includes(call));
    writeFileSync(copyPath, source.replace(call, `if (testCase.form !== 'differential JFET series-resistance noise') ${call}`));
    try {
      const run = spawnSync(process.execPath, ['--import', 'tsx', copyPath], { encoding: 'utf8', timeout: 120_000 });
      assert.notEqual(run.status, 0, 'unexpected success must fail the benchmark');
      assert.match(run.stderr, /differential JFET series-resistance noise unexpectedly succeeded/);
    } finally {
      unlinkSync(copyPath);
    }
  });
  it('runs against ngspice and reports every explicitly rejected form', { skip: !hasNgspice && 'ngspice not installed' }, () => {
    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx', resolve('benchmarks/differential-noise/compare.ts')],
      { encoding: 'utf8', timeout: 120_000 },
    );
    assert.equal(run.status, 0, `compare.ts exited ${run.status}\n${run.stderr}`);
    const report = JSON.parse(run.stdout.slice(run.stdout.indexOf('{')));
    assert.equal(report.identicalNetlistForBothEngines, true);
    assert.ok(report.matchedPointCount > 0);
    for (const key of ['outputDensity', 'inputDensity', 'integratedOutput', 'integratedInput']) {
      assert.ok(Number.isFinite(report.errors[key].maximumRelativeError), key);
    }
    assert.ok(report.unsupported.length > 0);
    for (const entry of report.unsupported) assert.equal(entry.status, 'explicitly rejected');
    assert.ok(!report.unsupported.some((entry: { form: string }) => entry.form === 'differential diode noise'));
    for (const form of ['BSIM3']) {
      assert.ok(report.unsupported.some((entry: { form: string }) => entry.form === `differential ${form} noise`));
    }
    assert.ok(report.unsupported.some((entry: { form: string }) => entry.form === 'differential JFET series-resistance noise'));
    assert.ok(!report.unsupported.some((entry: { form: string }) => entry.form === 'differential JFET noise'));
    const jfet = report.semiconductors.JFET;
    assert.equal(jfet.identicalNetlistForBothEngines, true);
    assert.equal(jfet.sha256, '3559aab4cbeed34018ac0eee589a37e5ce9cd1541b63b0a2468ae5e0554e58b7');
    assert.ok(jfet.matchedPointCount >= 3);
    for (const key of ['outputDensity', 'inputDensity', 'integratedOutput', 'integratedInput']) {
      assert.ok(jfet.errors[key].normalizedMaximumError <= 0.01, `JFET ${key}`);
    }
    for (const [form, sha256] of Object.entries({
      BJT: 'a8b990fee2a379f99be39d67a8795135d07b07f314eb4e470326be158274e7dd',
      MOS1: '65088cc05fbe2dc433d129a694426aff69e8c8a1135e21df8629686804b94a8e',
    })) {
      assert.ok(!report.unsupported.some((entry: { form: string }) => entry.form === `differential ${form} noise`));
      const comparison = report.semiconductors[form];
      assert.equal(comparison.identicalNetlistForBothEngines, true);
      assert.equal(comparison.sha256, sha256);
      assert.ok(comparison.matchedPointCount >= 3);
      for (const key of ['outputDensity', 'inputDensity', 'integratedOutput', 'integratedInput']) {
        assert.ok(comparison.errors[key].normalizedMaximumError <= 0.01, `${form} ${key}`);
      }
    }
    assert.equal(report.diode.identicalNetlistForBothEngines, true);
    assert.equal(report.diode.sha256, 'af7403a45b6e408d0af26123931e28e5d6fc78bec5848656d796ca47c11faa0d');
    assert.ok(report.diode.matchedPointCount > 0);
    for (const key of ['outputDensity', 'inputDensity', 'integratedOutput', 'integratedInput']) {
      assert.ok(report.diode.errors[key].normalizedMaximumError < 0.01, key);
    }
  });
});
