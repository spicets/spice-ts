import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { measureImportFootprint } from './import-footprint.mjs';

const cli = new URL('./import-footprint.mjs', import.meta.url);
test('counts unique transitive package modules in deterministic order', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'footprint space '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'package root'); mkdirSync(root);
  const files = {
    'index.mjs': "import './z.mjs'; import './a.mjs'; import '../outside.mjs'; export function parse(deck) { if (!deck.includes('.tran')) throw Error('deck'); }\n",
    'a.mjs': "import './z.mjs';\n",
    'z.mjs': 'export const value = 1;\n',
    'unused.mjs': 'throw Error("unused");\n',
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  writeFileSync(join(dir, 'outside.mjs'), 'export const external = 1;\n');
  writeFileSync(join(root, 'package.json'), '{"version":"1.2.3"}');
  const result = await measureImportFootprint(pathToFileURL(join(root, 'index.mjs')).href, root);
  assert.deepEqual(result.files.map(x => x.path), ['a.mjs', 'index.mjs', 'z.mjs']);
  assert.equal(result.loadedModuleSourceBytes, result.files.reduce((sum, f) => sum + f.bytes, 0));
  assert.equal(result.loadedModuleSourceBytes, ['a.mjs', 'index.mjs', 'z.mjs'].reduce((sum, name) => sum + Buffer.byteLength(files[name]), 0));
  assert.equal(result.coreVersion, '1.2.3');
  assert.equal(result.deckSha256, '0944ed6b76f64f56c8e04b48919f1e12b9de19df4e5a08708c4be314fa7a91b7');
  const previous = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = '--import=file:///definitely-missing-footprint-preload.mjs';
  try {
    assert.deepEqual(await measureImportFootprint(join(root, 'index.mjs'), root), result);
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
  }
  await assert.rejects(measureImportFootprint(join(root, '..', 'outside.mjs'), root), /outside/);
});
test('rejects outside entries and child failures', async t => {
  const root = mkdtempSync(join(tmpdir(), 'footprint-fail-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'bad.mjs'), 'throw Error("child exploded");');
  writeFileSync(join(root, 'common.cjs'), "exports.parse = () => require('./leaf.cjs');");
  writeFileSync(join(root, 'leaf.cjs'), 'module.exports = 1;');
  await assert.rejects(measureImportFootprint(join(root, 'common.cjs'), root), /CommonJS/);
  await assert.rejects(measureImportFootprint(join(root, '..', 'escape.mjs'), root), /outside|ENOENT/i);
  await assert.rejects(measureImportFootprint(join(root, 'bad.mjs'), root), /child exploded/);
});
test('rejects CommonJS loaded synchronously from ESM', async t => {
  const root = mkdtempSync(join(tmpdir(), 'footprint-require-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), '{"version":"1.0"}');
  writeFileSync(join(root, 'index.mjs'), "import { createRequire } from 'node:module'; const req = createRequire(import.meta.url); req('./leaf.cjs'); export function parse() {}\n");
  writeFileSync(join(root, 'leaf.cjs'), 'module.exports = 123;');
  await assert.rejects(measureImportFootprint(join(root, 'index.mjs'), root), /CommonJS/);
  writeFileSync(join(root, 'index.mjs'), "import { createRequire } from 'node:module'; const req = createRequire(import.meta.url); req('node:path'); export function parse() {}\n");
  assert.deepEqual((await measureImportFootprint(join(root, 'index.mjs'), root)).files.map(x => x.path), ['index.mjs']);
  writeFileSync(join(root, 'index.mjs'), "import { createRequire } from 'node:module'; const req = createRequire(import.meta.url); req('node:path'); try { req('./leaf.cjs'); } catch {} export function parse() {}\n");
  await assert.rejects(measureImportFootprint(join(root, 'index.mjs'), root), /CommonJS/);
});
test('CLI rejects malformed arguments', () => {
  for (const args of [[], ['only-one'], ['a', 'b', 'c']]) {
    const result = spawnSync(process.execPath, [fileURLToPath(cli), ...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /usage/i);
  }
});
