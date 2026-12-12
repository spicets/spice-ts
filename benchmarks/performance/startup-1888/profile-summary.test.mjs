import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { summarizeProfiles } from './profile-summary.mjs';

const frame = (functionName, url = '', lineNumber = -1, columnNumber = -1) => ({ functionName, url, lineNumber, columnNumber });
const profile = (nodes, samples, timeDeltas) => ({ nodes: nodes.map(([id, callFrame]) => ({ id, callFrame })), samples, timeDeltas });

test('attributes each delta to its sample and merges identities across processes', () => {
  const a = frame('foo', 'file:///a.js', 2, 3), b = frame('(garbage collector)');
  const result = summarizeProfiles([profile([[1, a], [2, b]], [1, 2, 1], [10, 20, 30]), profile([[9, a]], [9], [40])]);
  assert.equal(result.totalSampledMicroseconds, 100);
  assert.equal(result.sampleCount, 4);
  assert.deepEqual(result.buckets.map(x => [x.functionName, x.selfTimeMicroseconds, x.sampleCount]), [['foo', 80, 3], ['(garbage collector)', 20, 1]]);
  assert.equal(result.sourceMapping, 'unavailable');
});

test('sorts ties by exact raw identity and truncates top 15 deterministically', () => {
  const nodes = Array.from({ length: 18 }, (_, i) => [i + 1, frame(`f${String(17 - i).padStart(2, '0')}`)]);
  const p = profile(nodes, nodes.map(n => n[0]), nodes.map(() => 1));
  const a = summarizeProfiles([p]);
  assert.equal(a.buckets.length, 18);
  assert.deepEqual(a.top15.map(x => x.functionName), Array.from({ length: 15 }, (_, i) => `f${String(i).padStart(2, '0')}`));
  assert.equal(JSON.stringify(a), JSON.stringify(summarizeProfiles([p])));
  const ties = profile([[1, frame('x', 'b', 0, 0)], [2, frame('x', 'a', 1, 0)], [3, frame('x', 'a', 0, 1)], [4, frame('x', 'a', 0, 0)]], [1, 2, 3, 4], [1, 1, 1, 1]);
  assert.deepEqual(summarizeProfiles([ties]).buckets.map(x => [x.url, x.lineNumber, x.columnNumber]), [['a', 0, 0], ['a', 0, 1], ['a', 1, 0], ['b', 0, 0]]);
});

test('retains idle, GC, native and anonymous frames and handles zero samples', () => {
  const names = [frame('(idle)'), frame('(garbage collector)'), frame('native', 'node:internal/foo'), frame('', '')];
  const result = summarizeProfiles([profile(names.map((f, i) => [i + 1, f]), [1, 2, 3, 4], [0, 1, 2, 3])]);
  assert.equal(result.buckets.length, 4);
  assert.equal(result.buckets.reduce((sum, b) => sum + b.selfTimeMicroseconds, 0), result.totalSampledMicroseconds);
  assert.deepEqual(new Set(result.buckets.map(b => b.functionName)), new Set(names.map(f => f.functionName)));
  assert.deepEqual(summarizeProfiles([profile([], [], [])]), { sourceMapping: 'unavailable', totalSampledMicroseconds: 0, sampleCount: 0, buckets: [], top15: [] });
});

test('rejects malformed profiles before reporting results', () => {
  const good = profile([[1, frame('x')]], [1], [1]);
  for (const bad of [null, {}, profile([[1, frame('x')]], [1], []), profile([[1, frame('x')]], [2], [1]), ...[-1, NaN, Infinity, '1', null].map(d => profile([[1, frame('x')]], [1], [d])), profile([[1, frame('x')], [1, frame('y')]], [], []), profile([[1, {}]], [], [])]) {
    assert.throws(() => summarizeProfiles([good, bad]));
  }
  assert.throws(() => summarizeProfiles([]));
});

test('CLI rejects output pointing to an input through a directory symlink', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-summary-test-'));
  try {
    const cli = fileURLToPath(new URL('./profile-summary.mjs', import.meta.url));
    const real = join(dir, 'real'), alias = join(dir, 'alias');
    mkdirSync(real);
    symlinkSync(real, alias, 'dir');
    const input = join(real, 'in.cpuprofile');
    const original = JSON.stringify(profile([[1, frame('x')]], [1], [7]));
    writeFileSync(input, original);
    const result = spawnSync(process.execPath, [cli, '--output', join(alias, 'in.cpuprofile'), input], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /output must differ from input/);
    assert.equal(readFileSync(input, 'utf8'), original);
    const inputLink = join(dir, 'input-link.cpuprofile');
    symlinkSync(input, inputLink);
    const linkedInput = spawnSync(process.execPath, [cli, '--output', input, inputLink], { encoding: 'utf8' });
    assert.notEqual(linkedInput.status, 0);
    assert.equal(readFileSync(input, 'utf8'), original);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI invoked through a symlink prints help', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-summary-test-'));
  try {
    const cli = fileURLToPath(new URL('./profile-summary.mjs', import.meta.url));
    const link = join(dir, 'link.mjs');
    symlinkSync(cli, link);
    const result = spawnSync(process.execPath, [link, '--help'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Usage:.*PROFILE/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI returns JSON, help and preserves output on failure', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-summary-test-'));
  try {
    const cli = fileURLToPath(new URL('./profile-summary.mjs', import.meta.url));
    const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    const input = join(dir, 'in.cpuprofile'), input2 = join(dir, 'in2.cpuprofile'), output = join(dir, 'out.json');
    writeFileSync(input, JSON.stringify(profile([[1, frame('x')]], [1], [7])));
    writeFileSync(input2, JSON.stringify(profile([[44, frame('x')]], [44], [3])));
    const success = run(input, input2);
    assert.equal(success.status, 0, success.stderr);
    assert.equal(JSON.parse(success.stdout).totalSampledMicroseconds, 10);
    assert.equal(run('--output', output, input).status, 0);
    assert.equal(JSON.parse(readFileSync(output)).sampleCount, 1);
    writeFileSync(output, 'preserve me');
    writeFileSync(input2, '{broken');
    const failure = run('--output', output, input, input2);
    assert.notEqual(failure.status, 0);
    assert.equal(failure.stdout, '');
    assert.equal(readFileSync(output, 'utf8'), 'preserve me');
    assert.notEqual(run('--output', input, input).status, 0);
    const help = run('--help');
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage:.*PROFILE/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
