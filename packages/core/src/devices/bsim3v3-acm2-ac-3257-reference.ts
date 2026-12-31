// Self-authored MIT licensed decks. Run with spice-heavy pnpm exec tsx packages/core/src/devices/bsim3v3-acm2-ac-3257-reference.ts
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!execFileSync('ngspice', ['--version'], { encoding: 'utf8' }).includes('ngspice-47')) throw new Error('ngspice-47 required');
const dir = mkdtempSync(join(tmpdir(), 'acm2-ac-'));
try {
  const cases = [false, true].flatMap(pmos => [2, 5].flatMap(width => [27, 75].flatMap(temp => [false, true].map(control => {
    const text = `BSIM3 ACM2 AC ${pmos ? 'PMOS' : 'NMOS'}\nVDD vdd 0 1.8\nVB bulk 0 ${pmos ? '1.8' : '0'}\nVIN drive 0 DC 0.9 AC 1\nRG drive in 1k\nRD ${pmos ? '0' : 'vdd'} out 2k\nRS ${pmos ? 'vdd' : '0'} source 150\nM1 out in source bulk MOD W=${width}u L=0.5u ${temp === 75 ? '' : pmos ? 'AD=0 AS=7p PD=0.5u PS=15u' : 'AD=5p AS=7p PD=12u PS=15u'}\n.model MOD ${pmos ? 'PMOS' : 'NMOS'} LEVEL=8 VERSION=3.3.0 ACM=2 NQSMOD=0 ACNQSMOD=0\n+ VTH0=${pmos ? '-' : ''}0.5 K1=0.6 K2=-0.1 U0=400 TOX=4n VSAT=1.5e5\n+ CGSO=2.5e-10 CGDO=2.5e-10 CJ=${control ? '0' : '1e-3'} CJSW=${control ? '0' : '5e-10'} CJSWG=${control ? '0' : '7e-10'} TCJ=0.001 TCJSW=0.002\n+ WMLT=0.8 XW=0.1u HDIF=0.25u ${control ? '' : 'RDC=30 RSC=20'}\n.temp ${temp}\n.ac dec 5 1e6 1e11\n.save v(in) v(out) v(source) v(bulk) i(vdd) i(vin) i(vb)\n.end\n`;
    writeFileSync(join(dir, 'deck.cir'), text);
    const runs = [0, 1].map(() => {
      execFileSync('ngspice', ['-n', '-b', '-r', 'wave.raw', 'deck.cir'], { cwd: dir, env: { ...process.env, SPICE_ASCIIRAWFILE: '1', HOME: dir }, stdio: 'pipe' });
      const raw = readFileSync(join(dir, 'wave.raw'), 'utf8');
      const names = raw.split('\nVariables:')[1].split('Values:')[0].trim().split('\n').map(l => l.trim().split(/\s+/)[1]);
      const lines = raw.split('Values:')[1].trim().split('\n').filter(line => line.trim().length > 0);
      const samples = [];
      for (let i = 0; i < lines.length; i += names.length) {
        const entries = lines.slice(i, i + names.length).map((line, j) => (j === 0 ? line.trim().split(/\s+/)[1] : line.trim()).split(',').map(Number));
        samples.push(Object.fromEntries(names.map((name, j) => [name, entries[j]])));
      }
      return samples;
    });
    if (JSON.stringify(runs[0]) !== JSON.stringify(runs[1])) throw new Error('native runs differ');
    return { pmos, width, temp, control, deck: text, sha256: createHash('sha256').update(text).digest('hex'), samples: runs[0] };
  }))));
  writeFileSync(new URL('./bsim3v3-acm2-ac-3257.json', import.meta.url), JSON.stringify({ engine: 'ngspice-47', cases }) + '\n');
  console.log(`Captured ${cases.length} decks twice, ${cases[0].samples.length} points each`);
} finally { rmSync(dir, { recursive: true, force: true }); }