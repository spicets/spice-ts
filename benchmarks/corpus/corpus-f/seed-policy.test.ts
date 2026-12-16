import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stageSeedPolicy } from './seed-policy.js';

test('adds a seed after the title without changing the source buffer', () => {
  const original = Buffer.from('circuit title\nR1 1 0 1k\n.end\n');
  const staged = stageSeedPolicy(original);
  assert.equal(staged.toString(), 'circuit title\n.options seed=1\nR1 1 0 1k\n.end\n');
  assert.equal(original.toString(), 'circuit title\nR1 1 0 1k\n.end\n');
});

test('preserves explicit seed on options continuations and ignores comments', () => {
  const explicit = Buffer.from('title\r\n.options reltol=1e-3\r\n+ seed = 42\r\n.end\r\n');
  assert.deepEqual(stageSeedPolicy(explicit), explicit);
  const commented = Buffer.from('title\n* .options seed=9\n.end\n');
  assert.equal(stageSeedPolicy(commented).toString(), 'title\n.options seed=1\n* .options seed=9\n.end\n');
  const inlineComment = Buffer.from('title\n.options reltol=1e-3 $ seed=9\n.end\n');
  assert.equal(stageSeedPolicy(inlineComment).toString(), 'title\n.options seed=1\n.options reltol=1e-3 $ seed=9\n.end\n');
});
