import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const ngspice = spawnSync('which', ['ngspice'], { encoding: 'utf8' }).stdout.trim();
const version = ngspice && spawnSync(ngspice, ['--version'], { encoding: 'utf8' }).stdout;

test('publishes earlier results and the failed case when ngspice fails', { skip: !version || !version.includes('ngspice-47'), timeout: 120000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'waveform-report-test-'));
  try {
    const count = join(dir, 'count');
    const wrapper = join(dir, 'ngspice');
    writeFileSync(wrapper, `#!/bin/sh
if [ "$1" = "--version" ]; then exec '${ngspice}' "$@"; fi
n=0
[ ! -f '${count}' ] || read -r n < '${count}' || true
n=$((n + 1))
printf '%s' "$n" > '${count}'
if [ "$n" -eq 3 ]; then echo 'injected ngspice failure' >&2; exit 42; fi
exec '${ngspice}' "$@"
`);
    chmodSync(wrapper, 0o755);
    const run = spawnSync(process.execPath, ['--import', 'tsx', resolve('benchmarks/waveform-native-literals/compare.ts')], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir }, timeout: 110000,
    });
    assert.equal(run.status, 1);
    const output = JSON.parse(run.stdout);
    assert.equal(output.failed, true);
    assert.equal(output.reports.length, 3);
    assert.deepEqual(output.reports.slice(0, 2).map((report: { passed: boolean }) => report.passed), [true, true]);
    assert.deepEqual({ kind: output.reports[2].kind, source: output.reports[2].source, polarity: output.reports[2].polarity, passed: output.reports[2].passed }, { kind: 'SIN', source: 'I', polarity: 1, passed: false });
    assert.match(output.reports[2].error, /injected ngspice failure/);
    assert.equal(readFileSync(count, 'utf8'), '3');
    assert.equal(readdirSync(dir).some(name => name.startsWith('waveform-native-')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
