// SPDX-License-Identifier: MIT
// Self-authored identical decks; ngspice-47, BSD-3-Clause:
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/dio/dioload.c#L153-L165
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
const available = version.status === 0 && /ngspice-47\b/.test(version.stdout);
const cases = [false, true].flatMap(uic => [false, true].flatMap(charge =>
  [false, true].flatMap(forced => [-0.2, 0, 0.2].map(ic => ({ uic, charge, forced, ic, seeded: false })))));
cases.push(...[-0.2, 0, 0.2].map(ic => ({ uic: true, charge: true, forced: false, ic, seeded: true })));

describe.skipIf(!available)('diode IC ngspice-47 identical-deck oracle', () => {
  it.each(cases)('UIC=$uic charge=$charge forced=$forced IC=$ic seeded=$seeded', async ({ uic, charge, forced, ic, seeded }) => {
    const dir = mkdtempSync(join(tmpdir(), 'diode-ic-'));
    try {
      writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
      const deck = (withIc: boolean) => `diode IC oracle
V1 source 0 PULSE(0 0.1 2n 100p 100p 20n 40n)
${forced ? 'V2 out 0 PULSE(0 0.1 2n 100p 100p 20n 40n)' : 'R1 source out 1k\nC1 out 0 1p'}
D1 out 0 dm ${withIc ? `IC=${ic}` : ''} AREA=2 M=3 TEMP=30
.model dm D(IS=1e-14 CJO=${charge ? '1p' : '0'} TT=${charge ? '1n' : '0'})
${seeded ? '.ic v(out)=0.1' : ''}
.tran 20p 5n 0 20p${uic ? ' UIC' : ''}
.end
`;
      const path = join(dir, 'deck.cir');
      const raw = join(dir, 'out.raw');
      writeFileSync(path, deck(true));
      execFileSync('ngspice', ['-b', '-r', raw, path], { cwd: dir, stdio: 'pipe' });
      const [header, values] = readFileSync(raw, 'utf8').split('Values:');
      const variables = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
      const rows = values.trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
      const grid = rows.filter((_, i) => i % variables.length === variables.indexOf('time'));
      const ref = rows.filter((_, i) => i % variables.length === variables.indexOf('v(out)'));
      const native = (await simulate(deck(true))).transient!;
      const baseline = (await simulate(deck(false))).transient!;
      expect(native.time).toHaveLength(grid.length);
      expect(baseline.time).toEqual(native.time);
      let max = 0, sum = 0, norm = 0, normSum = 0;
      for (let i = 0; i < grid.length; i++) {
        expect(Math.abs(native.time[i] - grid[i])).toBeLessThan(1e-20);
        expect(native.voltage('out')[i]).toBe(baseline.voltage('out')[i]);
        const err = Math.abs(native.voltage('out')[i] - ref[i]);
        const relative = err / Math.max(Math.abs(ref[i]), 1e-9);
        max = Math.max(max, err); sum += err * err;
        norm = Math.max(norm, relative); normSum += relative * relative;
      }
      console.info(JSON.stringify({ uic, charge, forced, ic, seeded, points: grid.length, firstTime: grid[0], firstReference: ref[0], firstNative: native.voltage('out')[0], firstBaseline: baseline.voltage('out')[0], lastTime: grid.at(-1), lastReference: ref.at(-1), lastNative: native.voltage('out').at(-1), lastBaseline: baseline.voltage('out').at(-1), max, rms: Math.sqrt(sum / grid.length), norm, normRms: Math.sqrt(normSum / grid.length) }));
      if (forced) expect(max).toBeLessThanOrEqual(1e-8);
      else expect(norm).toBeLessThanOrEqual(1e-5);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
