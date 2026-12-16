#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Module, { isBuiltin, register } from 'node:module';
import { rcLadderTran } from '../scaling-m2-fixture.mjs';

const usage = 'usage: node import-footprint.mjs <built-core-entry> <package-root>';
const asPath = value => value.startsWith('file:') ? fileURLToPath(value) : resolve(value);
const inside = (root, path) => {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** Measure loaded-module source bytes, not heap usage or CPU work. */
export async function measureImportFootprint(entry, packageRoot) {
  if (typeof entry !== 'string' || !entry || typeof packageRoot !== 'string' || !packageRoot) throw Error(usage);
  const root = realpathSync(asPath(packageRoot));
  const entryPath = realpathSync(asPath(entry));
  if (!inside(root, entryPath)) throw Error('entry is outside package root');
  const temp = mkdtempSync(join(tmpdir(), 'spice-footprint-'));
  try {
    const log = join(temp, 'loaded.txt');
    const env = { ...process.env, SPICE_FOOTPRINT_LOG: log };
    delete env.NODE_OPTIONS;
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', pathToFileURL(entryPath).href], { env, encoding: 'utf8' });
    if (child.error) throw child.error;
    if (child.status !== 0) throw Error(`footprint child failed (${child.status}): ${child.stderr}`);
    const paths = new Set();
    for (const url of readFileSync(log, 'utf8').trim().split('\n')) {
      const path = realpathSync(fileURLToPath(url));
      if (inside(root, path)) paths.add(relative(root, path).split(sep).join('/'));
    }
    const files = [...paths].sort().map(path => ({ path, bytes: statSync(join(root, path)).size }));
    const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const deck = rcLadderTran(1000).netlist;
    return { entry: pathToFileURL(entryPath).href, coreVersion: packageJson.version ?? null, nodeVersion: process.version,
      deckSha256: createHash('sha256').update(deck).digest('hex'), files,
      loadedModuleSourceBytes: files.reduce((sum, file) => sum + file.bytes, 0) };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

async function main(args) {
  if (args[0] === '--child' && args.length === 2) {
    register(new URL('./import-footprint-hook.mjs', import.meta.url));
    // Asynchronous ESM hooks do not observe createRequire's synchronous loads.
    const originalLoad = Module._load;
    let commonJsAttempted = false;
    Module._load = function (request, ...rest) {
      if (!isBuiltin(request)) {
        commonJsAttempted = true;
        throw Error('CommonJS graphs are not supported by this measurement');
      }
      return originalLoad.call(this, request, ...rest);
    };
    const engine = await import(args[1]);
    if (typeof engine.parse !== 'function') throw Error('engine must export parse');
    await engine.parse(rcLadderTran(1000).netlist);
    if (commonJsAttempted) throw Error('CommonJS graphs are not supported by this measurement');
    return;
  }
  if (args.length !== 2 || args.some(arg => !arg)) throw Error(usage);
  console.log(JSON.stringify(await measureImportFootprint(...args), null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.stack ?? String(error)); process.exitCode = 1; });
}
