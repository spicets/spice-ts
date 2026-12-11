import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const worker = resolve('benchmarks/performance/startup-1888/worker.mjs');

test('CLI uses the selected engine once in order and returns stable measurements', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rc-worker-'));
  try {
    const log = join(dir, 'calls');
    const engine = join(dir, 'engine.mjs');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }));
    writeFileSync(engine, `import { appendFileSync } from 'node:fs';\nconst log = ${JSON.stringify(log)};\nappendFileSync(log, 'import\\n');\nexport function parse(s) { if (!s.includes('.tran')) throw Error('deck'); appendFileSync(log, 'parse\\n'); }\nexport async function simulate(s) { appendFileSync(log, 'simulate\\n'); return { transient: {time: [0, 1], voltages: new Map([['n1', [2, 3]]]), currents: new Map(), deviceVectors: []}, convergence: { transient: {acceptedSteps: 1} } }; }\n`);
    const run = () => spawnSync(process.execPath, [worker, engine, '10'], { encoding: 'utf8' });
    const a = run(); assert.equal(a.status, 0, a.stderr);
    const b = run(); assert.equal(b.status, 0, b.stderr);
    assert.equal(readFileSync(log, 'utf8'), 'import\nparse\nsimulate\nimport\nparse\nsimulate\n');
    const x = JSON.parse(a.stdout), y = JSON.parse(b.stdout);
    assert.equal(x.vectorHash, y.vectorHash);
    assert.equal(x.vectorHash, 'e6be2bc560af806ebc68f28c2502657dce0db8d174913a5c828df84f1ae1c0d2');
    assert.equal(x.pointCount, 2);
    assert.equal(x.coreVersion, '1.2.3');
    assert.equal(x.nodeVersion, process.version);
    assert.equal(x.counters.acceptedSteps, 1);
    assert.equal(x.counters.rejectedSteps, null);
    assert.deepEqual(Object.keys(x.counters).sort(), ['acceptedSteps', 'lteRetries', 'newtonIterations', 'nrRetries', 'rejectedSteps']);
    const alternative = join(dir, 'alternative.mjs');
    writeFileSync(alternative, `export function parse() { throw Error('selected alternative'); } export function simulate() {}`);
    const rejected = spawnSync(process.execPath, [worker, alternative, '10'], { encoding: 'utf8' });
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /selected alternative/);
    assert.equal(rejected.stdout, '');
    for (const key of ['importMs', 'parsePrecheckMs', 'simulateInclusiveMs', 'resultMappingMs']) assert.ok(Number.isFinite(x[key]) && x[key] >= 0, key);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('invalid arguments and missing modules fail without JSON success', () => {
  for (const args of [[], ['missing.mjs', '11'], ['missing.mjs', '10'], ['x', '10', 'extra'], ['x', '1e2']]) {
    const result = spawnSync(process.execPath, [worker, ...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0, args.join(' '));
    assert.equal(result.stdout, '');
    assert.notEqual(result.stderr, '');
  }
});
