// Self-authored MIT-licensed decks for https://github.com/spicets/spice-ts/issues/3266, https://opensource.org/license/mit.
// Native implementation: https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/devsup.c (BSD-3-Clause).
// Run: spice-heavy pnpm exec tsx packages/core/src/devices/bsim3v3-acm12-ac-3266-reference.ts
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!execFileSync('ngspice', ['--version'], { encoding: 'utf8' }).includes('ngspice-47')) throw new Error('ngspice-47 required');
const dir = mkdtempSync(join(tmpdir(), 'acm12-ac-3266-'));
try {
  const cases = [false, true].flatMap(pmos => [0.7].flatMap(bias => [0, 1].flatMap(calc => [false, true].flatMap(explicit => [1].flatMap(multiplier => [27, 75].map(temp => {
    const text = `BSIM3 ACM12 AC ${pmos ? 'PMOS' : 'NMOS'}\nVDD vdd 0 1.8\nVB bulk 0 ${pmos ? '1.8' : '0'}\nVIN drive 0 DC ${bias} AC 1\nRG drive in 1k\nRD ${pmos ? '0' : 'vdd'} out 2k\nRS ${pmos ? 'vdd' : '0'} source 150\nM1 out in source bulk MOD W=2u L=0.5u ${multiplier === 1 ? '' : `M=${multiplier}`} ${explicit ? 'AD=5p AS=7p PD=12u PS=15u' : ''}\n.model MOD ${pmos ? 'PMOS' : 'NMOS'} LEVEL=8 VERSION=3.3.0 ACM=12 CALCACM=${calc} RD=0 RS=0 RSH=0 HDIF=0.4u NQSMOD=0 ACNQSMOD=0\n+ VTH0=${pmos ? '-' : ''}0.5 K1=0.6 K2=-0.1 U0=400 TOX=4n VSAT=1.5e5\n+ CGSO=2.5e-10 CGDO=2.5e-10 CJ=1e-3 CJSW=5e-10 CJSWG=7e-10 TCJ=0.001 TCJSW=0.002 TCJSWG=0.003\n+ WMLT=0.8 XW=0.1u\n.temp ${temp}\n.op\n.ac dec 2 1e6 1e9\n.save v(in) v(out) v(source) v(bulk) i(vdd) i(vin) i(vb)\n.end\n`;
    writeFileSync(join(dir, 'deck.cir'), text);
    const runs = [0, 1].map(() => {
      execFileSync('ngspice', ['-n', '-b', '-r', 'wave.raw', 'deck.cir'], { cwd: dir, env: { ...process.env, SPICE_ASCIIRAWFILE: '1', HOME: dir }, stdio: 'pipe' });
      const raw = readFileSync(join(dir, 'wave.raw'), 'utf8');
      const plots = raw.split('Title:').filter(Boolean);
      const acRaw = plots.find(plot => plot.includes('Plotname: AC Analysis'))!;
      const opRaw = plots.find(plot => plot.includes('Plotname: Operating Point'))!;
      const opNames = opRaw.split('\nVariables:')[1].split('Values:')[0].trim().split('\n').map(l => l.trim().split(/\s+/)[1]);
      const opValues = opRaw.split('Values:')[1].trim().split('\n').filter(Boolean).map((line, i) => Number(i === 0 ? line.trim().split(/\s+/)[1] : line.trim()));
      const op = Object.fromEntries(opNames.map((name, i) => [name, opValues[i]]));
      const names = acRaw.split('\nVariables:')[1].split('Values:')[0].trim().split('\n').map(l => l.trim().split(/\s+/)[1]);
      const lines = acRaw.split('Values:')[1].trim().split('\n').filter(line => line.trim().length > 0);
      const samples = [];
      for (let i = 0; i < lines.length; i += names.length) {
        const entries = lines.slice(i, i + names.length).map((line, j) => (j === 0 ? line.trim().split(/\s+/)[1] : line.trim()).split(',').map(Number));
        // ngspice initializes only the real component of the frequency vector.
        entries[names.indexOf('frequency')][1] = 0;
        samples.push(Object.fromEntries(names.map((name, j) => [name, entries[j]])));
      }
      return { samples, op };
    });
    if (JSON.stringify(runs[0]) !== JSON.stringify(runs[1])) throw new Error('native runs differ');
    return { pmos, bias, calc, explicit, multiplier, temp, deck: text, sha256: createHash('sha256').update(text).digest('hex'), samples: runs[0].samples, op: runs[0].op };
  }))))));
  writeFileSync(new URL('./bsim3v3-acm12-ac-3266.json', import.meta.url), JSON.stringify({ engine: 'ngspice-47', cases }) + '\n');
  console.log(`Captured ${cases.length} decks twice, ${cases[0].samples.length} points each`);
} finally { rmSync(dir, { recursive: true, force: true }); }