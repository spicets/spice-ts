// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../simulate.js';
import { behavioralCardAsBSource } from './preprocessor.js';

// Self-authored MIT deck. eval_mvalue uses INPevaluate and %15.8e:
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/frontend/inpcom.c
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inpeval.c
const deck = (m: string) => `Behavioral resistor native M
V1 out 0 1
Vc ctrl 0 0
R1 out 0 r={1000+v(ctrl)} m=${m}
.op
.end
`;

describe('behavioral resistor native M', () => {
  it('uses the native scale rather than embedded RKM digits in public OP', async () => {
    const actual = (await simulate(deck('1k2'))).dc!.current('V1');
    const explicit = (await simulate(deck('1000'))).dc!.current('V1');
    expect(Math.abs(actual + 1)).toBeLessThanOrEqual(1e-10);
    expect(Math.abs(actual - explicit)).toBeLessThanOrEqual(1e-10);
  });

  it.each([
    ['+1k2', 1000], ['-2m5', -0.002], ['2.5e1', 25], ['1e2k', 100000],
    ['.5k2', 500], ['1.25meg9', 1250000], ['5m5il', 0.005], ['7volts', 7],
  ])('reads m=%s using the native numeric prefix', (literal, value) => {
    expect(behavioralCardAsBSource(`R1 out 0 r={1000+v(ctrl)} m=${literal}`))
      .toContain(`i = (${value})*v(out, 0)`);
  });

  it.each(['invalid', '{factor}', '1e999', '1e+', '1!'])('rejects invalid m=%s', literal => {
    expect(() => behavioralCardAsBSource(`R1 out 0 r={1000+v(ctrl)} m=${literal}`)).toThrow();
  });

  it('preserves default, temperature coefficients and native exponential rounding', () => {
    expect(behavioralCardAsBSource('R1 out 0 r={1000+v(ctrl)} tc1=0.01 tc2=1e-5'))
      .toContain('i = v(out, 0)/(1000+v(ctrl)) tc1=0.01 tc2=1e-5 reciproctc=1');
    expect(behavioralCardAsBSource('R1 out 0 r={1000+v(ctrl)} m=1.23456789123'))
      .toContain('i = (1.23456789)*v(out, 0)');
  });
});

const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
describe.skipIf(version.status !== 0 || !/ngspice-47\b/.test(version.stdout))('ngspice-47 identical-deck oracle', () => {
  it('matches a DC sweep across four controls', async () => {
    const netlist = deck('1k2').replace('.op', '.dc Vc 0 3 1');
    const dir = mkdtempSync(join(tmpdir(), 'behavioral-m-'));
    try {
      writeFileSync(join(dir, 'deck.cir'), netlist);
      execFileSync('ngspice', ['-n', '-b', '-D', 'filetype=ascii', '-r', 'out.raw', 'deck.cir'], { cwd: dir, stdio: 'pipe' });
      const raw = readFileSync(join(dir, 'out.raw'), 'utf8').split('Values:');
      const names = raw[0].split('\nVariables:\n')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
      const values = raw[1].trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
      const vector = (name: string) => values.filter((_, i) => i % names.length === names.indexOf(name));
      const reference = vector('i(v1)');
      const sweep = (await simulate(netlist)).dcSweep!;
      const actual = sweep.current('V1');
      expect(reference).toHaveLength(4);
      expect(actual).toHaveLength(reference.length);
      expect(Array.from(sweep.sweepValues)).toEqual(vector('v(v-sweep)'));
      const peak = Math.max(...reference.map(Math.abs));
      const errors = reference.map((value, i) => (actual[i] - value) / peak);
      const max = Math.max(...errors.map(Math.abs));
      const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
      const sha256 = createHash('sha256').update(netlist).digest('hex');
      console.info(`identical deck sha256=${sha256} DC current: native=${reference.length} spice-ts=${actual.length} max=${max} rms=${rms}`);
      expect(max).toBeLessThanOrEqual(1e-6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
