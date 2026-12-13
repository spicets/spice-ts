#!/usr/bin/env node
import { readFile, writeFile, rename, unlink, realpath } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { loadSourceMaps, mappedSummary } from './source-mapping.mjs';

// CDP Profiler.Profile: each timeDelta is the microseconds since the previous
// sample (or startTime for the first), paired with samples at the same index.
// https://chromedevtools.github.io/devtools-protocol/tot/Profiler/#type-Profile
// Buckets retain the raw V8 CallFrame identity; line and column are zero-based.
export function summarizeProfiles(profiles) {
  if (!Array.isArray(profiles) || profiles.length === 0) throw new Error('expected at least one profile');
  const buckets = new Map();
  let totalSampledMicroseconds = 0, sampleCount = 0;
  for (const profile of profiles) {
    if (!profile || !Array.isArray(profile.nodes) || !Array.isArray(profile.samples) || !Array.isArray(profile.timeDeltas)) throw new Error('profile requires nodes, samples and timeDeltas arrays');
    if (profile.samples.length !== profile.timeDeltas.length) throw new Error('samples and timeDeltas lengths differ');
    const nodes = new Map();
    for (const node of profile.nodes) {
      const f = node?.callFrame;
      if (!Number.isSafeInteger(node?.id) || nodes.has(node.id) || !f || typeof f.functionName !== 'string' || typeof f.url !== 'string' || !Number.isSafeInteger(f.lineNumber) || !Number.isSafeInteger(f.columnNumber)) throw new Error('invalid or duplicate node/callFrame');
      nodes.set(node.id, f);
    }
    for (let i = 0; i < profile.samples.length; i++) {
      const f = nodes.get(profile.samples[i]), delta = profile.timeDeltas[i];
      if (!f) throw new Error(`unknown sample node ID: ${profile.samples[i]}`);
      if (typeof delta !== 'number' || !Number.isFinite(delta) || delta < 0) throw new Error('invalid timeDelta');
      const key = JSON.stringify([f.functionName, f.url, f.lineNumber, f.columnNumber]);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { functionName: f.functionName, url: f.url, lineNumber: f.lineNumber, columnNumber: f.columnNumber, selfTimeMicroseconds: 0, sampleCount: 0 };
        buckets.set(key, bucket);
      }
      bucket.selfTimeMicroseconds += delta;
      bucket.sampleCount++;
      totalSampledMicroseconds += delta;
      sampleCount++;
      if (!Number.isFinite(bucket.selfTimeMicroseconds) || !Number.isFinite(totalSampledMicroseconds)) throw new Error('timeDelta total overflow');
    }
  }
  const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const sorted = [...buckets.values()].sort((a, b) => b.selfTimeMicroseconds - a.selfTimeMicroseconds || compareText(a.functionName, b.functionName) || compareText(a.url, b.url) || a.lineNumber - b.lineNumber || a.columnNumber - b.columnNumber);
  return { sourceMapping: 'unavailable', totalSampledMicroseconds, sampleCount, buckets: sorted, top15: sorted.slice(0, 15) };
}

const help = `Usage: node profile-summary.mjs [--output FILE] [--map JS MAP] PROFILE [PROFILE ...]

Summarize raw V8 CPU-profile self time in microseconds as JSON. Each sample
receives its corresponding timeDelta, including the first delta from startTime.
Profiles are combined by raw function name, URL, zero-based line and column.
Source mapping is unavailable unless explicit local JS/map pairs are supplied.
Idle, GC, native and anonymous frames are kept.
Without --output, JSON is written to stdout. No phases or speed claims are inferred.
`;

async function main(args) {
  if (args.length === 1 && args[0] === '--help') { process.stdout.write(help); return; }
  const paths = [];
  const mapPairs = [];
  let output;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output') {
      if (output !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('--output requires one file');
      output = args[++i];
    } else if (args[i] === '--map') {
      if (!args[i + 1] || !args[i + 2] || args[i + 1].startsWith('--') || args[i + 2].startsWith('--')) throw new Error('--map requires JS and MAP files');
      mapPairs.push([args[++i], args[++i]]);
    } else if (args[i].startsWith('--')) throw new Error(`unknown option: ${args[i]}`);
    else paths.push(args[i]);
  }
  if (!paths.length) throw new Error('provide at least one profile; use --help');
  if (output) {
    const entry = async path => resolve(await realpath(dirname(path)), basename(path));
    const outputEntry = await entry(output);
    const inputEntries = await Promise.all([...paths, ...mapPairs.flat()].flatMap(path => [entry(path), realpath(path)]));
    if (inputEntries.includes(outputEntry)) throw new Error('output must differ from input');
  }
  const profiles = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, 'utf8'))));
  const summary = summarizeProfiles(profiles);
  const json = JSON.stringify(mapPairs.length ? mappedSummary(summary, await loadSourceMaps(mapPairs)) : summary, null, 2) + '\n';
  if (!output) { process.stdout.write(json); return; }
  const temp = resolve(dirname(output), `.${basename(output)}.${randomUUID()}.tmp`);
  try { await writeFile(temp, json, { flag: 'wx' }); await rename(temp, output); }
  finally { await unlink(temp).catch(() => {}); }
}

let entryUrl;
try { if (process.argv[1]) entryUrl = pathToFileURL(realpathSync(process.argv[1])).href; }
catch { /* A non-file entry point can import this module. */ }
if (import.meta.url === entryUrl) {
  main(process.argv.slice(2)).catch(error => { console.error(`profile-summary: ${error.message}`); process.exitCode = 1; });
}
