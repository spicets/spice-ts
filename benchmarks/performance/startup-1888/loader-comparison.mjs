#!/usr/bin/env node
// Example: node loader-comparison.mjs --entry packages/core/dist/index.js --sizes 10,100 --rounds 3 --output /path/report.json
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rcLadderTran } from '../scaling-m2-fixture.mjs';
import { statistics, validateSample } from './paired-runner.mjs';

const worker = resolve(dirname(fileURLToPath(import.meta.url)), 'worker.mjs');
const require = createRequire(import.meta.url);
const phases = ['importMs', 'parsePrecheckMs', 'simulateInclusiveMs', 'resultMappingMs', 'childWallMs'];

function parseArgs(args) {
  const opts = {};
  if (args.length % 2) throw Error('flags require values');
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    if (!['--entry', '--sizes', '--rounds', '--output'].includes(flag) || !args[i + 1] || args[i + 1].startsWith('--') || Object.hasOwn(opts, flag)) throw Error('invalid or duplicate flag');
    opts[flag] = args[i + 1];
  }
  if (['--entry', '--sizes', '--rounds', '--output'].some(x => !opts[x])) throw Error('required flags: --entry --sizes --rounds --output');
  const sizes = opts['--sizes'].split(',');
  if (sizes.some(x => !['10', '100', '1000'].includes(x)) || new Set(sizes).size !== sizes.length) throw Error('invalid sizes');
  if (!/^[1-9]\d*$/.test(opts['--rounds']) || !Number.isSafeInteger(Number(opts['--rounds']))) throw Error('invalid rounds');
  return { entry: resolve(opts['--entry']), sizes: sizes.map(Number), rounds: Number(opts['--rounds']), output: resolve(opts['--output']) };
}

function installedLoader() {
  try {
    const loader = require.resolve('tsx');
    const tsxVersion = JSON.parse(readFileSync(require.resolve('tsx/package.json'), 'utf8')).version;
    return { loader, tsxVersion };
  } catch (error) { throw Error(`tsx loader unavailable: ${error.message}`); }
}

export function main(args, spawn = spawnSync, loaderInfo = installedLoader()) {
  const options = parseArgs(args);
  const { loader, tsxVersion } = loaderInfo;
  if (typeof loader !== 'string' || !existsSync(loader) || typeof tsxVersion !== 'string' || !tsxVersion) throw Error('tsx loader unavailable');
  const inputs = [options.entry, worker, loader, fileURLToPath(import.meta.url)];
  if (inputs.some(p => p === options.output || (existsSync(p) && existsSync(options.output) && realpathSync(p) === realpathSync(options.output)))) throw Error('output must not overwrite an input');
  const report = { schemaVersion: 1, method: { comparison: 'same built core and worker, plain Node vs tsx loader; not source vs dist', ordering: 'alternating per round', childWallMs: 'parent-observed process wall time', parsePrecheckMs: 'extra explicit parse precheck', simulateInclusiveMs: 'inclusive simulate call' }, nodeVersion: process.version, tsxVersion, options, sizes: {} };
  for (const nodes of options.sizes) {
    const samples = { plainNode: [], tsxLoader: [] };
    const invocation = {
      plainNode: { command: process.execPath, args: [worker, options.entry, String(nodes)] },
      tsxLoader: { command: process.execPath, args: ['--import', loader, worker, options.entry, String(nodes)] },
    };
    for (let round = 0; round < options.rounds; round++) {
      for (const name of round % 2 ? ['tsxLoader', 'plainNode'] : ['plainNode', 'tsxLoader']) {
        const call = invocation[name];
        const start = performance.now();
        const child = spawn(call.command, call.args, { encoding: 'utf8', maxBuffer: 1024 * 1024 });
        const childWallMs = performance.now() - start;
        if (child.error || child.status !== 0) throw Error(`worker or loader failed (${child.status}): ${child.error?.message ?? child.stderr}`);
        samples[name].push({ round: round + 1, ...validateSample(child.stdout, options.entry, nodes), childWallMs });
      }
    }
    const all = [...samples.plainNode, ...samples.tsxLoader];
    const first = all[0];
    if (all.some(x => x.vectorHash !== first.vectorHash || x.pointCount !== first.pointCount || x.coreVersion !== first.coreVersion || x.nodeVersion !== first.nodeVersion)) throw Error('worker identity or waveform mismatch');
    const summarize = name => ({ invocation: invocation[name], modulePath: first.modulePath, coreVersion: first.coreVersion, nodeVersion: first.nodeVersion, vectorHash: first.vectorHash, pointCount: first.pointCount, samples: samples[name], metrics: Object.fromEntries(phases.map(k => [k, statistics(samples[name].map(x => x[k]))])) });
    const plainNode = summarize('plainNode'), tsxLoader = summarize('tsxLoader');
    report.sizes[nodes] = { deck: { fixture: 'rcLadderTran', nodes, sha256: createHash('sha256').update(rcLadderTran(nodes).netlist).digest('hex') }, plainNode, tsxLoader, comparison: { medianDifferenceMs: Object.fromEntries(phases.map(k => [k, tsxLoader.metrics[k].median - plainNode.metrics[k].median])) } };
  }
  const temporary = `${options.output}.${process.pid}.tmp`;
  let created = false;
  try { writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' }); created = true; renameSync(temporary, options.output); }
  finally { if (created) { try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.stack ?? String(error)); process.exitCode = 1; }
}
