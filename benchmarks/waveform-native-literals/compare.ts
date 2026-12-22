// Self-authored MIT test decks. Run: spice-heavy pnpm exec tsx benchmarks/waveform-native-literals/compare.ts
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../../packages/core/src/simulate.js';
import { parseNgspiceRaw } from '../comparison-harness.js';

async function main(): Promise<void> {
  const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
  if (!version.stdout.includes('ngspice-47')) throw new Error('Requires ngspice-47');
  const dir = mkdtempSync(join(tmpdir(), 'waveform-native-'));
  const reports = [];
  let failed = false;
  try {
    writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
    const waveforms = {
      SIN: 'SIN(0 1k5 250 1m5)',
      PULSE: 'PULSE(0 1k5 1m5 100u 100u 1m 4m)',
      PWL: 'PWL(0 0 1m5 0 2m 1k5 4m 1k5)',
    };
    cases: for (const [kind, waveform] of Object.entries(waveforms)) for (const source of ['V', 'I']) for (const polarity of [1, -1]) {
      try {
        const pins = polarity === 1 ? 'in 0' : '0 in';
        const input = `native waveform RC\n${source}1 ${pins} ${waveform}\n${source === 'V' ? 'R1 in out 1' : 'R1 in out 0.001'}\nR2 out 0 1\nC1 out 0 1m\n.tran 2u 4m\n.end\n`;
        writeFileSync(join(dir, 'input.cir'), input);
        const run = spawnSync('ngspice', ['-b', '-r', 'output.raw', 'input.cir'], { cwd: dir, env: { ...process.env, HOME: dir }, encoding: 'utf8', timeout: 30000 });
        if (run.status !== 0) throw new Error(`ngspice failed (status ${run.status}, signal ${run.signal}): ${run.error?.message ?? ''}\n${run.stdout}\n${run.stderr}`);
        const plot = parseNgspiceRaw(readFileSync(join(dir, 'output.raw'), 'utf8'))[0];
        const own = (await simulate(input)).transient!;
        const reference = plot.signals['v(out)'].map(value => value.re);
        const peak = Math.max(...reference.map(Math.abs));
        const errors: number[] = [];
        let j = 0;
        for (let i = 0; i < own.time.length; i++) {
          const t = own.time[i];
          if (t < plot.grid[0] || t > plot.grid[plot.grid.length - 1]) continue;
          while (j + 1 < reference.length - 1 && plot.grid[j + 1] < t) j++;
          const fraction = (t - plot.grid[j]) / (plot.grid[j + 1] - plot.grid[j]);
          const ref = reference[j] + (reference[j + 1] - reference[j]) * fraction;
          errors.push(Math.abs(own.voltage('out')[i] - ref) / peak);
        }
        const max = Math.max(...errors);
        const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
        const passed = errors.length > 0 && Number.isFinite(max) && max <= 1e-3;
        if (!passed) failed = true;
        reports.push({ kind, source, polarity, points: errors.length, peak, max, rms, passed });
      } catch (error) {
        failed = true;
        reports.push({ kind, source, polarity, passed: false, error: error instanceof Error ? error.message : String(error) });
        break cases;
      }
    }
    console.log(JSON.stringify({ machine: { arch: arch(), cpu: cpus()[0]?.model }, oracle: 'ngspice-47', alignment: 'ngspice interpolated at spice-ts times', reports, failed }, null, 2));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  if (failed) process.exitCode = 1;
}
void main();
