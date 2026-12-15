// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';
import { parseLtraModelCard } from './transmission-line-parser.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-authored deck. ngspice-47, identical deck, .op: v(out) = 0.04761905 V.
const opDeck = (r: string) => `LTRA model numeric OP
V1 in 0 1
O1 in 0 out 0 tl
R1 out 0 50
.model tl ltra R=${r} L=1u C=1n len=1
.op
.end`;

describe('LTRA model native numeric literals (#2813)', () => {
  it('public OP treats embedded R as the native scaled prefix', async () => {
    const embedded = await simulate(opDeck('1k5'));
    const control = await simulate(opDeck('1000'));
    const actual = embedded.dc!.voltage('out');
    console.info('LTRA OP embedded:', actual, 'explicit:', control.dc!.voltage('out'));
    expect(Math.abs(actual - 0.04761905)).toBeLessThanOrEqual(1e-6);
    expect(actual).toBe(control.dc!.voltage('out'));
    expect(parse(opDeck('1k5')).compile().models.get('tl')?.params.R).toBe(1000);
  });

  // ngspice-47: src/spicelib/devices/ltra/ltra.c declares IF_REAL fields;
  // src/spicelib/parser/inpgmod.c passes them to INPgetValue/INPevaluate.
  it.each([
    ['R', '+1k5', 1000], ['L', '1u5', 1e-6], ['C', '1n5', 1e-9],
    ['LEN', '1k5', 1000], ['R', '-2m5', -0.002], ['L', '+2.5e-6', 2.5e-6],
    ['C', '1e2p', 1e-10], ['LEN', '1mil5', 25.4e-6], ['R', '12', 12],
    ['L', '250n', 250e-9], ['LEN', '1d2', 100],
  ])('reads %s=%s as %s', (key, literal, expected) => {
    const model = parseLtraModelCard(['.model', 'tl', 'ltra', `${key}=${literal}`], 1);
    expect(Math.abs(model.params[key] - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-12);
  });
});

const nativeVersion = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
const hasNative = nativeVersion.status === 0 && /ngspice-47\b/.test(nativeVersion.stdout);

describe.skipIf(!hasNative)('ngspice-47 LTRA transient oracle', () => {
  it('matches numeric-equivalent deck and native at the uniform 1% peak metric', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ltra-numeric-'));
    try {
      const deck = (model: string) => `LTRA model numeric transient
V1 source 0 PULSE(0 1 1n 100p 100p 100n 200n)
RS source input 50
O1 input 0 output 0 tl
RL output 0 50
.model tl ltra ${model} STEPLIMIT
.tran 20p 12n 0 20p
.end
`;
      const embedded = deck('R=2k5 L=250u5 C=100n5 LEN=1m5');
      const explicit = deck('R=2000 L=250u C=100n LEN=1m');
      writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
      writeFileSync(join(dir, 'deck.cir'), embedded);
      execFileSync('ngspice', ['-b', '-r', 'out.raw', 'deck.cir'], { cwd: dir, stdio: 'pipe' });
      const raw = readFileSync(join(dir, 'out.raw'), 'utf8').split('Values:');
      const names = raw[0].split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
      const values = raw[1].trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
      expect(values.length % names.length).toBe(0);
      const vector = (name: string) => values.filter((_, i) => i % names.length === names.indexOf(name));
      const time = vector('time');
      expect(time.length).toBeGreaterThan(2);
      const actual = (await simulate(embedded)).transient!;
      const control = (await simulate(explicit)).transient!;
      let worst = 0;
      for (const node of ['input', 'output']) {
        const reference = vector(`v(${node})`);
        const measured = actual.voltage(node);
        expect(reference).toHaveLength(time.length);

        const peak = Math.max(...reference.map(Math.abs));
        expect(peak).toBeGreaterThan(0);
        let max = 0;
        let j = 1;
        for (let i = 0; i < time.length; i++) {
          while (j < actual.time.length - 1 && actual.time[j] < time[i]) j++;
          const fraction = (time[i] - actual.time[j - 1]) / (actual.time[j] - actual.time[j - 1]);
          const interpolated = measured[j - 1] + fraction * (measured[j] - measured[j - 1]);
          max = Math.max(max, Math.abs(interpolated - reference[i]));
        }
        worst = Math.max(worst, max / peak);
      }
      console.info('LTRA native transient peak-normalized worst:', worst, 'samples:', time.length);
      expect(worst).toBeLessThanOrEqual(0.01);
      expect(actual.time).toEqual(control.time);
      for (const node of ['input', 'output']) {
        expect(actual.voltage(node)).toEqual(control.voltage(node));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
