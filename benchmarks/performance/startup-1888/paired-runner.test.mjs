import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const runner = resolve('benchmarks/performance/startup-1888/paired-runner.mjs');
function fixture() {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'paired-'));
  const log = join(dir, 'log');
  function engine(name, version, values = '[0, 1]') {
    const folder = join(dir, name); importMkdir(folder);
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ version }));
    const file = join(folder, 'index.mjs');
    writeFileSync(file, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, '${name}\\n');\nlet calls = 0;\nexport function parse() {}\nexport function simulate() { if (++calls !== 1) throw Error('not fresh'); return { transient: {time: ${values}, voltages: new Map(), currents: new Map(), deviceVectors: []} }; }`);
    return file;
  }
  return { dir, log, engine };
}
import { mkdirSync as importMkdir } from 'node:fs';
function run(f, a, b, extra = []) {
  return spawnSync(process.execPath, [runner, '--baseline', a, '--candidate', b, '--sizes', '10', '--rounds', '3', '--output', join(f.dir, 'report.json'), ...extra], { encoding: 'utf8' });
}

test('paired CLI selects explicit engines in alternating fresh processes and retains differences', () => {
  const f = fixture();
  try {
    const a = f.engine('a', '1.0.0'), b = f.engine('b', '2.0.0', '[0, 1, 2]');
    const result = run(f, a, b); assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(f.log, 'utf8').trim().split('\n'), ['a','b','b','a','a','b']);
    const r = JSON.parse(readFileSync(join(f.dir, 'report.json')));
    assert.equal(r.sizes['10'].baseline.samples.length, 3);
    assert.equal(r.sizes['10'].candidate.samples.length, 3);
    assert.equal(r.sizes['10'].baseline.samples[0].modulePath, a);
    assert.equal(r.sizes['10'].candidate.samples[0].coreVersion, '2.0.0');
    assert.equal(r.sizes['10'].baseline.samples[0].counters.rejectedSteps, null);
    assert.equal(r.sizes['10'].baseline.pointCount, 2);
    assert.equal(r.sizes['10'].candidate.pointCount, 3);
    assert.equal(r.sizes['10'].comparison.pointCountEqual, false);
    assert.equal(r.sizes['10'].comparison.vectorHashEqual, false);
    assert.ok(r.sizes['10'].baseline.samples.every(x => Number.isFinite(x.childWallMs) && x.childWallMs >= 0));
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('statistics use interpolated quartiles', async () => {
  const { statistics } = await import('./paired-runner.mjs');
  assert.deepEqual(statistics([1, 2, 3, 4]), { median: 2.5, q1: 1.75, q3: 3.25, iqr: 1.5 });
});

test('rejects invalid sample arguments and failing children without report', () => {
  const f = fixture();
  try {
    const a = f.engine('a', '1.0.0');
    for (const extra of [['--rounds','NaN'], ['--rounds','Infinity'], ['--rounds','0'], ['--sizes','11'], ['--rounds','1.5']]) {
      const x = run(f, a, a, extra); assert.notEqual(x.status, 0, extra.join(' ')); assert.equal(existsSync(join(f.dir, 'report.json')), false);
    }
    const x = run(f, a, join(f.dir, 'missing.mjs')); assert.notEqual(x.status, 0); assert.equal(existsSync(join(f.dir, 'report.json')), false);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('rejects malformed or inconsistent worker data', async () => {
  const { validateSample } = await import('./paired-runner.mjs');
  assert.throws(() => validateSample('not json', '/engine', 10));
  const f = fixture();
  try {
    const a = f.engine('a', '1.0.0');
    writeFileSync(join(f.dir, 'package.json'), JSON.stringify({ version: '3.0.0' }));
    const unstable = join(f.dir, 'unstable.mjs');
    writeFileSync(unstable, `import { existsSync, writeFileSync } from 'node:fs'; const p=${JSON.stringify(join(f.dir,'seen'))}; const n=existsSync(p)?3:2; writeFileSync(p,'x'); export function parse(){}; export function simulate(){return {transient:{time:Array.from({length:n},(_,i)=>i),voltages:new Map(),currents:new Map(),deviceVectors:[]}}}`);
    const x = run(f, a, unstable); assert.notEqual(x.status, 0); assert.match(x.stderr, /inconsistent/i); assert.equal(existsSync(join(f.dir, 'report.json')), false);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
