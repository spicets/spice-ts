import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from './paired-runner.mjs';

test('opt-in profiling records validated unique profiles in alternating order', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'profile-test-'));
  try {
    const output = join(dir, 'report.json'), profiles = join(dir, 'profiles'), calls = [];
    const child = (exe, args) => {
      calls.push(args);
      const filename = args.find(x => x.startsWith('--cpu-prof-name=')).split('=')[1];
      writeFileSync(join(profiles, filename), JSON.stringify({ nodes: [{ id: 1 }], samples: [1], timeDeltas: [3] }));
      const path = args.at(-2), nodes = Number(args.at(-1));
      return { status: 0, stdout: JSON.stringify({ modulePath: path, nodes, coreVersion: '1', nodeVersion: process.version, vectorHash: 'a'.repeat(64), pointCount: 2, importMs: 1, parsePrecheckMs: 2, simulateInclusiveMs: 3, resultMappingMs: 4, counters: { acceptedSteps: null, rejectedSteps: null, newtonIterations: null, nrRetries: null, lteRetries: null } }) };
    };
    main(['--baseline', join(dir,'a'), '--candidate', join(dir,'b'), '--sizes','10', '--rounds','2', '--output',output, '--cpu-profile-dir',profiles], undefined, child);
    const report = JSON.parse(readFileSync(output));
    assert.deepEqual(calls.map(x => x.at(-2)), [join(dir,'a'), join(dir,'b'), join(dir,'b'), join(dir,'a')]);
    assert.ok(calls.every(x => x[0] === '--cpu-prof' && !x.some(y => y.includes('loader'))));
    assert.equal(new Set(calls.map(x => x.find(y => y.startsWith('--cpu-prof-name=')))).size, 4);
    assert.deepEqual(report.profiles.map(x => [x.engine, x.size, x.round, x.modulePath, x.nodeVersion]), [['baseline',10,1,join(dir,'a'),process.version],['candidate',10,1,join(dir,'b'),process.version],['candidate',10,2,join(dir,'b'),process.version],['baseline',10,2,join(dir,'a'),process.version]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('default invocation omits profiler flags', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'profile-default-'));
  try {
    let args;
    const spawn = (_, argv) => { args = argv; return { status: 1, stderr: 'stop' }; };
    assert.throws(() => main(['--baseline',join(dir,'a'),'--candidate',join(dir,'b'),'--sizes','10','--rounds','1','--output',join(dir,'report')], undefined, spawn), /worker failed/);
    assert.equal(args.length, 3);
    assert.ok(args[0].endsWith('/worker.mjs'));
    assert.ok(args.every(x => !x.includes('--cpu-prof') && !x.includes('loader')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('failed children and missing or malformed profiles preserve prior report', () => {
  for (const kind of ['child', 'missing', 'json', 'unknown-id', 'mismatched']) {
    const dir = mkdtempSync(join(process.env.TMPDIR, 'profile-failure-'));
    try {
      const output = join(dir,'report'), profiles = join(dir,'profiles');
      writeFileSync(output, 'prior report');
      const spawn = (_, argv) => {
        const path = join(profiles, argv.find(x => x.startsWith('--cpu-prof-name=')).split('=')[1]);
        if (kind === 'child') return { status: 1, stderr: 'failure' };
        if (kind === 'json') writeFileSync(path, '{');
        if (kind === 'unknown-id') writeFileSync(path, JSON.stringify({ nodes: [{ id: 1 }], samples: [2], timeDeltas: [1] }));
        if (kind === 'mismatched') writeFileSync(path, JSON.stringify({ nodes: [{ id: 1 }], samples: [1], timeDeltas: [] }));
        return { status: 0, stdout: '{}' };
      };
      assert.throws(() => main(['--baseline',join(dir,'a'),'--candidate',join(dir,'b'),'--sizes','10','--rounds','1','--output',output,'--cpu-profile-dir',profiles], undefined, spawn), /worker failed|profile/i, kind);
      assert.equal(readFileSync(output, 'utf8'), 'prior report');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('existing temporary report is never removed', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'profile-temp-'));
  try {
    const output = join(dir, 'report'), temporary = `${output}.${process.pid}.tmp`;
    writeFileSync(temporary, 'prior temporary');
    const result = path => ({ modulePath: path, coreVersion: '1', nodeVersion: process.version, vectorHash: 'a'.repeat(64), pointCount: 2, importMs: 1, parsePrecheckMs: 2, simulateInclusiveMs: 3, resultMappingMs: 4, childWallMs: 5 });
    assert.throws(() => main(['--baseline',join(dir,'a'),'--candidate',join(dir,'b'),'--sizes','10','--rounds','1','--output',output], result), /EEXIST/);
    assert.equal(readFileSync(temporary, 'utf8'), 'prior temporary');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('existing profile directory or colliding path is rejected without overwriting', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'profile-collision-'));
  try {
    const input = join(dir, 'input'); writeFileSync(input, 'input');
    for (const profile of [dir, input, join(dir, 'report')]) {
      assert.throws(() => main(['--baseline',input,'--candidate',input,'--sizes','10','--rounds','1','--output',join(dir,'report'),'--cpu-profile-dir',profile]));
      assert.equal(readFileSync(input, 'utf8'), 'input');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
