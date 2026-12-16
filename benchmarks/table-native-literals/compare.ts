// SPDX-License-Identifier: MIT
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulate } from '../../packages/core/src/simulate.js';
import { parseNgspiceRaw } from '../comparison-harness.js';

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const run = mkdtempSync(join(tmpdir(), 'table-2829-'));
  try {
    writeFileSync(join(run, '.spiceinit'), 'set ngbehavior=ltps\nset filetype=ascii\n');
    const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
    if (version.status !== 0 || !version.stdout.includes('ngspice-47')) throw new Error('ngspice-47 required');
    const cases = [];
    for (const name of ['e', 'g']) {
      const deck = readFileSync(join(here, `${name}.cir`));
      const path = join(run, `${name}.cir`);
      const raw = join(run, `${name}.raw`);
      writeFileSync(path, deck);
      const reference = spawnSync('ngspice', ['-b', '-r', raw, path], { cwd: run, encoding: 'utf8' });
      if (reference.status !== 0) throw new Error(`ngspice failed: ${reference.stderr}`);
      const plot = parseNgspiceRaw(readFileSync(raw, 'utf8'))[0];
      const expected = plot.signals['v(out)'].map(value => value.re);
      if (expected.length !== 1) throw new Error('expected one operating-point sample');
      let actual: number | null = null;
      let error: string | null = null;
      try { actual = (await simulate(deck.toString('utf8'))).dc!.voltage('out'); }
      catch (cause) { error = String(cause); }
      const difference = actual === null ? null : Math.abs(actual - expected[0]);
      if (!Number.isFinite(expected[0])) error = 'non-finite ngspice sample';
      else if (actual !== null && !Number.isFinite(actual)) error = 'non-finite spice-ts sample';
      else if (difference !== null && !Number.isFinite(difference)) error = 'non-finite absolute error';
      const absoluteError = error === null ? difference : null;
      cases.push({ name, sha256: createHash('sha256').update(deck).digest('hex'), ngspiceExit: reference.status,
        samples: expected.length, ngspice: Number.isFinite(expected[0]) ? expected[0] : null,
        spiceTs: actual !== null && Number.isFinite(actual) ? actual : null, failure: error,
        maxAbsoluteError: absoluteError, rmsAbsoluteError: absoluteError });
    }
    console.log(JSON.stringify({ version: version.stdout.split('\n').find(line => line.includes('ngspice-47'))?.trim(),
      configuration: 'set ngbehavior=ltps; set filetype=ascii', cases }, null, 2));
    if (process.argv.includes('--check') && cases.some(c => c.maxAbsoluteError === null || !Number.isFinite(c.maxAbsoluteError) || c.maxAbsoluteError > 1e-8)) process.exitCode = 1;
  } finally { rmSync(run, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
