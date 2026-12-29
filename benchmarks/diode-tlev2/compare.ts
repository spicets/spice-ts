// Self-authored MIT fixtures. Run: spice-heavy pnpm exec tsx benchmarks/diode-tlev2/compare.ts
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { simulate } from '../../packages/core/src/simulate.js';

async function main() {
  const version = execFileSync('ngspice', ['--version'], { encoding: 'utf8' });
  if (!version.includes('ngspice-47 ')) throw new Error('ngspice-47 required');
  const dir = mkdtempSync(join(tmpdir(), 'diode-tlev2-'));
  const reports: unknown[] = [];
  let losses = 0;
  try {
    for (const temp of [-20, 27, 100]) for (const tlev of [0, 1, 2]) {
      for (const fixture of ['forward', 'sidewall', 'breakdown', 'dtemp'] as const) {
        const reverse = fixture === 'breakdown';
        const extras = fixture === 'sidewall' ? 'eg=1.3 gap1=0.001 gap2=700 jsw=2e-14 ns=1.3' : '';
        const instance = fixture === 'sidewall' ? 'area=2 pj=3 m=4' : fixture === 'dtemp' ? 'dtemp=15' : '';
        const breakdown = reverse ? 'bv=5 ibv=1m tcv=0.001' : '';
        const deck = `TLEV2 native parity ${fixture}
V1 in 0 ${reverse ? -10 : 1}
R1 in out ${reverse ? '1k' : '100'}
D1 out 0 DM ${instance}
.model DM D(level=1 tlev=${tlev} is=1e-14 n=1 ${extras} ${breakdown})
.temp ${temp}
.op
.print op v(in) v(out) i(v1)
.end
`;
        const path = join(dir, 'case.cir');
        writeFileSync(path, deck);
        const native = () => {
          const run = spawnSync('ngspice', ['-b', path], { encoding: 'utf8' });
          if (run.status !== 0) throw new Error(`ngspice failed: ${run.stderr} ${run.stdout}`);
          const rows = run.stdout.split('\n').map(line => line.trim().split(/\s+/))
            .filter(parts => parts.length === 4 && /^\d+$/.test(parts[0]))
            .map(parts => parts.slice(1).map(Number));
          if (rows.length !== 1 || rows[0].some(value => !Number.isFinite(value))) throw new Error(`native output missing: ${run.stdout}`);
          return rows[0];
        };
        const reference = native();
        if (JSON.stringify(reference) !== JSON.stringify(native())) throw new Error('native self-disagreement');
        const result = await simulate(deck);
        const actual = [result.dc!.voltage('in'), result.dc!.voltage('out'), result.dc!.current('V1')];
        for (const [index, signal, floor] of [[0, 'v(in)', 1e-4], [1, 'v(out)', 1e-4], [2, 'i(v1)', 1e-10]] as const) {
          const error = Math.abs(reference[index] - actual[index]) / Math.max(floor, Math.abs(reference[index]));
          const pass = Number.isFinite(error) && error <= 0.01;
          if (!pass) losses++;
          reports.push({ temp, tlev, fixture, signal, reference: reference[index], actual: actual[index], max: error, rms: error, pass });
        }
      }
    }
    for (const temp of [-20, 27, 100]) for (const tlev of [0, 1, 2]) {
      const deck = `TLEV2 AC junction capacitance
V1 a 0 DC -1 AC 1
D1 a 0 dm area=2 pj=3 m=4
.model dm D(level=1 tlev=${tlev} is=1e-14 n=1 cjo=10p vj=0.8 m=0.4 cjsw=4p vjsw=0.7 mjsw=0.3 eg=1.3 gap1=0.001 gap2=700)
.temp ${temp}
.ac lin 1 1meg 1meg
.print ac v(a) i(v1)
.end
`;
      const path = join(dir, 'ac.cir');
      writeFileSync(path, deck);
      const native = () => {
        const run = spawnSync('ngspice', ['-b', path], { encoding: 'utf8' });
        if (run.status !== 0) throw new Error(`ngspice AC failed: ${run.stderr} ${run.stdout}`);
        const rows = run.stdout.split('\n').map(line => line.trim().replace(',', '').split(/\s+/))
          .filter(parts => parts.length === 4 && parts[0] === '0' && Number(parts[1]) === 1e6)
          .map(parts => [Number(parts[2]), Number(parts[3])]);
        if (rows.length !== 2 || rows.flat().some(value => !Number.isFinite(value))) throw new Error(`native AC output missing: ${run.stdout}`);
        return rows;
      };
      const reference = native();
      if (JSON.stringify(reference) !== JSON.stringify(native())) throw new Error('native AC self-disagreement');
      const result = await simulate(deck);
      const voltage = result.ac!.voltage('a')[0]!;
      const current = result.ac!.current('V1')[0]!;
      const components = (value: typeof voltage) => [value.magnitude * Math.cos(value.phase * Math.PI / 180), value.magnitude * Math.sin(value.phase * Math.PI / 180)];
      const actual = [components(voltage), components(current)];
      for (const [index, signal, floor] of [[0, 'v(a)', 1e-4], [1, 'i(v1)', 1e-10]] as const) {
        const peak = Math.max(floor, Math.hypot(...reference[index] as [number, number]));
        const error = Math.hypot(reference[index][0] - actual[index][0], reference[index][1] - actual[index][1]) / peak;
        const pass = Number.isFinite(error) && error <= 0.01;
        if (!pass) losses++;
        reports.push({ temp, tlev, fixture: 'ac', signal, reference: reference[index], actual: actual[index], max: error, rms: error, pass });
      }
    }
    for (const [file, signals] of [
      ['native-sweep.cir', ['v(a)', 'v(b)', 'v(c)', 'v(d)', 'v2#branch', 'v0#branch', 'vx#branch', 'vside#branch']],
      ['native-breakdown.cir', ['v(a)', 'v(b)', 'vt#branch', 'vz#branch']],
    ] as const) {
      const deck = readFileSync(new URL(file, import.meta.url), 'utf8');
      const path = join(dir, file);
      writeFileSync(path, deck);
      const native = () => {
        const run = spawnSync('ngspice', ['-b', path], { encoding: 'utf8' });
        if (run.status !== 0) throw new Error(`ngspice sweep failed: ${run.stderr} ${run.stdout}`);
        const columns: Record<string, number[]> = {};
        for (const section of run.stdout.split(/Index\s+temp-sweep/).slice(1)) {
          const names = section.split('\n')[0].trim().split(/\s+/);
          const rows = section.split('\n').map(line => line.trim().split(/\s+/))
            .filter(parts => parts.length === names.length + 2 && /^\d+$/.test(parts[0]));
          if (rows.length !== 3 || rows.some((row, i) => Number(row[1]) !== [-20, 40, 100][i])) throw new Error('native sweep grid mismatch');
          names.forEach((name, j) => { columns[name] = rows.map(row => Number(row[j + 2])); });
        }
        if (signals.some(signal => !columns[signal] || columns[signal].some(value => !Number.isFinite(value)))) throw new Error('native sweep output missing');
        return columns;
      };
      const reference = native();
      if (JSON.stringify(reference) !== JSON.stringify(native())) throw new Error('native sweep self-disagreement');
      const result = await simulate(deck);
      if (Array.from(result.dcSweep!.sweepValues).join(',') !== '-20,40,100') throw new Error('spice-ts sweep grid mismatch');
      for (const signal of signals) {
        const voltage = signal.startsWith('v(');
        const name = voltage ? signal.slice(2, -1) : signal.replace('#branch', '');
        const actual = Array.from(voltage ? result.dcSweep!.voltage(name) : result.dcSweep!.current(name));
        const expected = reference[signal];
        const peak = Math.max(voltage ? 1e-4 : 1e-10, ...expected.map(Math.abs));
        const errors = expected.map((value, i) => Math.abs(value - actual[i]));
        const max = Math.max(...errors) / peak;
        const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length) / peak;
        const pass = actual.length === expected.length && Number.isFinite(max) && max <= 0.01 && rms <= 0.01;
        if (!pass) losses++;
        reports.push({ fixture: file, signal, reference: expected, actual, max, rms, pass });
      }
    }
    console.log(JSON.stringify({ version: 'ngspice-47', repeats: 2, losses, reports }, null, 2));
    if (losses) process.exitCode = 1;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
void main();