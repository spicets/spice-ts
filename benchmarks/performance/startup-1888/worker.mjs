#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rcLadderTran } from '../scaling-m2-fixture.mjs';

// Find the package containing the explicit entry, without substituting this checkout's version.
function packageVersion(entry) {
  let dir = dirname(entry);
  while (true) {
    try {
      const value = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')).version;
      return typeof value === 'string' ? value : null;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function mapResult(result) {
  const tran = result?.transient;
  if (!tran || !tran.time) throw Error('missing transient vectors');
  const legacyKeys = ['voltageArrays', 'currentArrays'];
  const currentKeys = ['voltages', 'currents', 'deviceVectors'];
  const has = key => key in tran;
  const getter = key => typeof Object.getOwnPropertyDescriptor(Object.getPrototypeOf(tran), key)?.get === 'function';
  const backedGetters = legacyKeys.every(has) && getter('voltages') && getter('currents');
  const legacy = legacyKeys.every(has) && !has('deviceVectors') &&
    ((!has('voltages') && !has('currents')) || backedGetters);
  const current = currentKeys.every(has) && (!legacyKeys.some(has) || backedGetters);
  if (!legacy && !current) throw Error('missing or mixed transient vector schema');
  const voltages = legacy ? tran.voltageArrays : tran.voltages;
  const currents = legacy ? tran.currentArrays : tran.currents;
  if (!(voltages instanceof Map) || !(currents instanceof Map) ||
      (current && !(tran.deviceVectors instanceof Map) && !Array.isArray(tran.deviceVectors))) throw Error('invalid transient vectors');
  if (backedGetters) {
    const same = (a, b) => a instanceof Map && b instanceof Map && a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
    if (!same(tran.voltageArrays, tran.voltages) || !same(tran.currentArrays, tran.currents)) throw Error('inconsistent transient vector schema');
  }
  const vectors = [
    ['time', tran.time],
    ...[...voltages].map(([name, values]) => [`v(${name})`, values]),
    ...[...currents].map(([name, values]) => [`i(${name})`, values]),
    ...(current ? tran.deviceVectors : []),
  ];
  vectors.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const hash = createHash('sha256');
  for (const [name, values] of vectors) {
    if (typeof name !== 'string' || !Number.isSafeInteger(values?.length) || values.length !== tran.time.length) throw Error('invalid transient vector');
    const nameBytes = Buffer.from(name, 'utf8');
    const header = Buffer.alloc(8);
    header.writeUInt32LE(nameBytes.length, 0);
    header.writeUInt32LE(values.length, 4);
    hash.update(header.subarray(0, 4)).update(nameBytes).update(header.subarray(4));
    const bytes = Buffer.alloc(values.length * 8);
    for (let i = 0; i < values.length; i++) {
      if (!Number.isFinite(values[i])) throw Error('non-finite transient vector value');
      bytes.writeDoubleLE(values[i], i * 8);
    }
    hash.update(bytes);
  }
  if (!tran.time.length) throw Error('empty transient result');
  const counters = {};
  for (const key of ['acceptedSteps', 'rejectedSteps', 'newtonIterations', 'nrRetries', 'lteRetries']) {
    const value = result.convergence?.transient?.[key];
    if (value != null && (!Number.isSafeInteger(value) || value < 0)) throw Error(`invalid counter ${key}`);
    counters[key] = value ?? null;
  }
  return { vectorHash: hash.digest('hex'), pointCount: tran.time.length, counters };
}

async function main(args) {
  if (args.length !== 2 || !args[0] || !['10', '100', '1000'].includes(args[1])) throw Error('usage: node worker.mjs <built-core-module-path> <10|100|1000>');
  const modulePath = resolve(args[0]);
  const nodes = Number(args[1]);
  const deck = rcLadderTran(nodes).netlist;
  let start = performance.now();
  const engine = await import(pathToFileURL(modulePath).href);
  const importMs = performance.now() - start;
  if (typeof engine.parse !== 'function' || typeof engine.simulate !== 'function') throw Error('engine must export parse and simulate');
  start = performance.now();
  await engine.parse(deck);
  const parsePrecheckMs = performance.now() - start;
  start = performance.now();
  const result = await engine.simulate(deck);
  const simulateInclusiveMs = performance.now() - start;
  start = performance.now();
  const mapped = mapResult(result);
  const resultMappingMs = performance.now() - start;
  const coreVersion = packageVersion(modulePath);
  console.log(JSON.stringify({ modulePath, nodes, coreVersion, nodeVersion: process.version,
    importMs, parsePrecheckMs, simulateInclusiveMs, resultMappingMs, ...mapped }));
}

main(process.argv.slice(2)).catch(error => { console.error(error.stack ?? String(error)); process.exitCode = 1; });
