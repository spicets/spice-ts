import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { runNgspicePacked } from '../../corpus-f/outcomes.js';
import { stageSeedPolicy } from '../../corpus-f/seed-policy.js';
import { encodeExecution } from './packed-oracle.js';
import { sampleParameters } from './sampled-parameters.js';

const ROOT = 'benchmarks/corpus/corpus-r';
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

async function main() {
  const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
  if (version.status !== 0 || !/\bngspice-47\b/.test(version.stdout)) throw new Error('requires ngspice-47');
  const manifest = JSON.parse(await readFile(`${ROOT}/manifest.json`, 'utf8'));
  const circuit = manifest.circuits.find((entry: { id: string }) => entry.id === 'r-12');
  if (!circuit) throw new Error('missing r-12');
  const original = await readFile(circuit.localPath);
  if (hash(original) !== circuit.sha256) throw new Error('fixture hash mismatch');
  const input = stageSeedPolicy(original);
  const executions: string[] = [];
  for (let i = 0; i < 3; i++) {
    const run = await runNgspicePacked(input, circuit);
    if (run.status !== 'success') throw new Error(`ngspice failed: ${run.firstErrorLine}`);
    for (const analysis of run.execution.analyses) {
      const columns = [analysis.grid, ...(analysis.secondaryGrid ? [analysis.secondaryGrid] : []),
        ...Object.values(analysis.signals).flatMap(signal => signal.im ? [signal.re, signal.im] : [signal.re])];
      if (columns.some(column => column.some(value => !Number.isFinite(value) || Object.is(value, -0)))) {
        throw new Error('non-finite or negative-zero samples cannot be represented losslessly in JSON');
      }
    }
    const execution = encodeExecution(run.execution);
    const bytes = JSON.stringify(execution);
    console.log(`vector SHA-256 ${i + 1}: ${hash(bytes)}`);
    executions.push(bytes);
  }
  if (!executions.every(bytes => bytes === executions[0])) throw new Error('ngspice vector payloads differ');
  const sampledParameters = sampleParameters(input);
  if (!sampledParameters || sampledParameters.status !== 'verified') throw new Error('sampled parameters not verified');
  const oracle = { ngspiceVersion: 'ngspice-47', executionSha256: hash(input), vectorSha256: hash(executions[0]), execution: JSON.parse(executions[0]), sampledParameters };
  await writeFile(`${ROOT}/oracle/r-12.seed1.ngspice-47.json`, JSON.stringify(oracle, null, 2) + '\n');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
