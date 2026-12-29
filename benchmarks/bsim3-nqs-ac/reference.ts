// Run with spice-heavy pnpm exec tsx benchmarks/bsim3-nqs-ac/reference.ts
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deck } from './decks.js';
if (!execFileSync('ngspice', ['--version'], { encoding: 'utf8' }).includes('ngspice-47')) throw new Error('ngspice-47 required');
const dir = mkdtempSync(join(tmpdir(), 'nqs-ac-'));
try {
  const cases = [false, true].flatMap(pmos => [0, 1].map(nqs => {
    const text = deck(pmos, nqs);
    writeFileSync(join(dir, 'deck.cir'), text);
    execFileSync('ngspice', ['-n', '-b', '-r', 'wave.raw', 'deck.cir'], { cwd: dir, env: { ...process.env, SPICE_ASCIIRAWFILE: '1', HOME: dir }, stdio: 'pipe' });
    const raw = readFileSync(join(dir, 'wave.raw'), 'utf8');
    const names = raw.split('\nVariables:')[1].split('Values:')[0].trim().split('\n').map(l => l.trim().split(/\s+/)[1]);
    const lines = raw.split('Values:')[1].trim().split('\n').filter(line => line.trim().length > 0);
    const samples = [];
    for (let i = 0; i < lines.length; i += names.length) {
      const entries = lines.slice(i, i + names.length).map((line, j) => {
        const field = j === 0 ? line.trim().split(/\s+/)[1] : line.trim();
        return field.split(',').map(Number);
      });
      samples.push(Object.fromEntries(names.map((name, j) => [name, entries[j]])));
    }
    return { pmos, nqs, deck: text, sha256: createHash('sha256').update(text).digest('hex'), names, samples };
  }));
  writeFileSync(new URL('./ngspice.json', import.meta.url), JSON.stringify({ engine: 'ngspice-47', cases }) + '\n');
  console.log(cases.map(c => ({ pmos: c.pmos, nqs: c.nqs, names: c.names, points: c.samples.length })));
} finally { rmSync(dir, { recursive: true, force: true }); }
