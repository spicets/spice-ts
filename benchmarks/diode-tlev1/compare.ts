// Self-authored MIT benchmark. Run with spice-heavy pnpm exec tsx benchmarks/diode-tlev1/compare.ts.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { simulate } from '../../packages/core/src/simulate.js';

async function main() {
const version = execFileSync('ngspice', ['--version'], { encoding: 'utf8' });
if (!version.includes('ngspice-47 ')) throw new Error('ngspice-47 required');
const dir = mkdtempSync(join(process.env.TMPDIR!, 'diode-tlev1-'));
const reports: unknown[] = [];
let losses = 0;
try {
  for (const temp of [-20, 27, 80]) for (const tlev of [0, 1]) {
    for (const control of ['nominal', 'zero-tcv', 'scaled']) for (const analysis of ['op', 'dc']) {
      const tcv = control === 'zero-tcv' ? 0 : 0.001;
      const instance = control === 'scaled' ? 'AREA=2 M=3' : '';
      const deck = `Diode TLEV parity
V1 in 0 -10
R1 in out 1k
D1 out 0 DM ${instance}
.model DM D (LEVEL=1 IS=1e-14 BV=5 IBV=1m TNOM=27 TCV=${tcv} TLEV=${tlev})
.temp ${temp}
.${analysis === 'op' ? 'op' : 'dc V1 -8 -12 -1'}
.print ${analysis} v(out) i(v1)
.end
`;
      const path = join(dir, 'case.cir');
      writeFileSync(path, deck);
      const native = () => {
        const run = spawnSync('ngspice', ['-b', path], { encoding: 'utf8' });
        if (run.status !== 0) throw new Error(`ngspice failed: ${run.stderr}`);
        const rows = run.stdout.split('\n').map(line => line.trim().split(/\s+/))
          .filter(parts => parts.length === (analysis === 'op' ? 3 : 4) && /^\d+$/.test(parts[0]))
          .map(parts => parts.slice(1).map(Number));
        if (rows.length !== (analysis === 'op' ? 1 : 5)) throw new Error(`native output missing rows: ${run.stdout}`);
        if (analysis === 'dc' && rows.some((row, i) => row.shift() !== -8 - i)) throw new Error('native sweep grid mismatch');
        if (rows.some(row => row.some(value => !Number.isFinite(value)))) throw new Error('non-finite native data');
        return rows;
      };
      const reference = native();
      if (JSON.stringify(reference) !== JSON.stringify(native())) throw new Error('native self-disagreement');
      const result = await simulate(deck);
      if (analysis === 'dc' && Array.from(result.dcSweep!.sweepValues).some((value, i) => value !== -8 - i)) {
        throw new Error('spice-ts sweep grid mismatch');
      }
      const actual = analysis === 'op'
        ? [[result.dc!.voltage('out'), result.dc!.current('V1')]]
        : Array.from(result.dcSweep!.voltage('out'), (v, i) => [v, result.dcSweep!.current('V1')[i]]);
      if (actual.length !== reference.length || actual.some(row => row.some(value => !Number.isFinite(value)))) {
        throw new Error('spice-ts returned missing or non-finite data');
      }
      for (const [index, signal, floor] of [[0, 'v(out)', 1e-4], [1, 'i(v1)', 1e-10]] as const) {
        const errors = reference.map((row, i) => Math.abs(row[index] - actual[i][index]));
        const peak = Math.max(floor, ...reference.map(row => Math.abs(row[index])));
        const max = Math.max(...errors) / peak;
        const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length) / peak;
        if (max > 0.01) losses++;
        reports.push({ temp, tlev, control, analysis, signal, max, rms, pass: max <= 0.01 });
      }
    }
  }
  console.log(JSON.stringify({ version: 'ngspice-47', repeats: 2, losses, reports }, null, 2));
  if (losses) process.exitCode = 1;
} finally { rmSync(dir, { recursive: true, force: true }); }
}
void main();
