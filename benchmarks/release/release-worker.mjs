#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { deserialize, serialize } from 'node:v8';

const [inputPath, outputPath, adapterPath] = process.argv.slice(2);
if (!inputPath || !outputPath || !adapterPath) throw Error('expected job, result and adapter paths');
const job = deserialize(readFileSync(inputPath));
if (!Buffer.isBuffer(job.input) || !job.circuit || !['baseline', 'candidate'].includes(job.engine) || typeof job.coreModule !== 'string') {
  throw Error('invalid release worker job');
}
const { runNativeSpiceTs } = await import(pathToFileURL(adapterPath).href);
const started = performance.now();
const phases = {};
const execution = await runNativeSpiceTs(job.input, job.circuit, { coreModule: job.coreModule,
  ...(job.phases ? { phaseObserver: (phase, value) => { phases[phase] = value; } } : {}) });
writeFileSync(outputPath, serialize({ execution, runtimeMs: performance.now() - started, ...(job.phases ? { phases } : {}) }));
