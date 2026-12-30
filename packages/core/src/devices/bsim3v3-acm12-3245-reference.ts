#!/usr/bin/env tsx
// MIT. Original decks by spice-ts contributors. Oracle: ngspice-47.
// Native sources (Modified BSD): https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/devsup.c
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3ld.c
// https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3temp.c
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const output = new URL('./bsim3v3-acm12-3245.ngspice.json', import.meta.url);
const version = execFileSync('ngspice', ['-v'], { encoding: 'utf8' });
if (!version.includes('ngspice-47')) throw new Error('ngspice-47 required');
const cases = [];
for (const polarity of [1, -1]) for (const bias of [0, 0.1, 0.25]) for (const calc of ['default', '0', '1']) for (const geometry of ['default', 'explicit', 'partial']) for (const temperature of [27, 60]) for (const multiplier of [1, 3]) {
  const name = `${polarity === 1 ? 'n' : 'p'}-b${bias}-calc${calc}-${geometry}-t${temperature}-m${multiplier}`;
  const explicit = geometry === 'explicit' ? ' AD=3p AS=4p PD=6u PS=7u' : geometry === 'partial' ? ' AD=3p PS=7u' : '';
  const wmlt = ` WMLT=0.5 XW=0.2u HDIF=0.4u${calc === 'default' ? '' : ` CALCACM=${calc}`}`;
  const deck = [
    `* ${name}: original MIT ACM12 deck`,
    `VD d 0 ${polarity * 0.3}`, `VG g 0 ${polarity * 0.9}`, 'VS s 0 0', `VB b 0 ${polarity * bias}`,
    `M1 d g s b MOD L=1u W=2u${explicit} M=${multiplier}`,
    `.model MOD ${polarity === 1 ? 'NMOS' : 'PMOS'} (LEVEL=8 VERSION=3.3.0 ACM=12 JS=100 JSW=2e-4 RD=0 RS=0 RSH=0${wmlt})`,
    `.temp ${temperature}`, '.op', '.end',
  ].join('\n');
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'acm12-3245-'));
  try {
    const instrumented = deck.replace('.end', '.control\nset numdgt=15\nrun\nprint i(vd) i(vg) i(vs) i(vb)\n.endc\n.end');
    const path = join(dir, 'deck.cir');
    writeFileSync(path, instrumented);
    const result = execFileSync('ngspice', ['-b', path], { cwd: dir, encoding: 'utf8' });
    const currents = ['vd', 'vg', 'vs', 'vb'].map(source => {
      const match = result.match(new RegExp(`^i\\(${source}\\) = (\\S+)`, 'm'));
      if (!match) throw new Error(`${name}: missing i(${source})`);
      const value = Number(match[1]);
      if (!Number.isFinite(value)) throw new Error(`${name}: nonfinite i(${source})`);
      return value;
    });
    const sweepDeck = deck.replace('.op', `.dc VD ${polarity * 0.1} ${polarity * 0.5} ${polarity * 0.2}`);
    const sweepInstrumented = sweepDeck.replace('.end', '.control\nset numdgt=15\nrun\nwrdata currents.dat i(vd) i(vg) i(vs) i(vb)\n.endc\n.end');
    writeFileSync(path, sweepInstrumented);
    execFileSync('ngspice', ['-b', path], { cwd: dir, encoding: 'utf8' });
    const sweep = readFileSync(join(dir, 'currents.dat'), 'utf8').trim().split('\n').map(line => {
      const values = line.trim().split(/\s+/).map(Number);
      return { voltage: values[0], currents: [values[1], values[3], values[5], values[7]] };
    });
    if (sweep.length !== 3 || sweep.some(point => !Number.isFinite(point.voltage) || point.currents.some(value => !Number.isFinite(value)))) throw new Error(`${name}: bad sweep`);
    cases.push({ name, deck, currents, sweepDeck, sweep });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const text = `${JSON.stringify({ engine: 'ngspice-47', source: 'a80f6e3e95d51534905b1f23410a951802666656', license: 'MIT decks, ngspice Modified BSD', cases }, null, 2)}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== text) throw new Error('reference differs');
  console.log(`verified ${cases.length} decks`);
} else {
  writeFileSync(output, text);
  console.log(`wrote ${cases.length} decks`);
}
