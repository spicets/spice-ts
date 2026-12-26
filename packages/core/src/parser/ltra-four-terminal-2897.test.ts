// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-authored MIT deck, identical to the ngspice-47 operating point oracle.
const deck = `Four terminal LTRA operating point
VREF1 ref1 0 2
VREF2 ref2 0 3
VIN in ref1 1
O1 in ref1 out ref2 line
RL out ref2 50
.model line LTRA(R=1 L=1u C=1n LEN=1)
.op
.end`;

describe('four-terminal LTRA (#2897)', () => {
  it('reports a structured singular failure for an unanchored port', async () => {
    await expect(simulate(`Unanchored LTRA
V1 in 0 1
O1 in 0 out floating line
R1 out floating 50
.model line LTRA(R=1 L=1u C=1n LEN=1)
.op
.end`)).rejects.toMatchObject({ code: 'SINGULAR_MATRIX' });
  });

  it('simulates separate port references with differential DC voltage', async () => {
    const dc = (await simulate(deck)).dc!;
    // ngspice-47 uses the positive-node difference in its DC load for this deck.
    expect(dc.voltage('out') - dc.voltage('ref2')).toBeCloseTo(0, 8);
  });
});

const hasNative = /ngspice-47\b/.test(spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).stdout ?? '');

describe.skipIf(!hasNative)('four-terminal ngspice-47 transient oracle', () => {
  it('matches differential port voltages at matched timepoints', async () => {
    const transientDeck = `Four terminal LTRA transient
VREF1 ref1 0 2
VREF2 ref2 0 3
V1 source ref1 PULSE(0 1 1n 100p 100p 100n 200n)
RS source input 50
O1 input ref1 output ref2 line
RL output ref2 50
.model line ltra R=2000 L=250u C=100n LEN=1m STEPLIMIT
.tran 20p 12n 0 20p
.end
`;
    const dir = mkdtempSync(join(tmpdir(), 'ltra-four-terminal-'));
    try {
      writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
      writeFileSync(join(dir, 'deck.cir'), transientDeck);
      execFileSync('ngspice', ['-b', '-r', 'out.raw', 'deck.cir'], { cwd: dir, stdio: 'pipe' });
      const raw = readFileSync(join(dir, 'out.raw'), 'utf8').split('Values:');
      const names = raw[0].split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
      const values = raw[1].trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
      const vector = (name: string) => values.filter((_, i) => i % names.length === names.indexOf(name));
      const time = vector('time');
      expect(time.length).toBeGreaterThanOrEqual(20);
      const actual = (await simulate(transientDeck)).transient!;
      expect(actual.time[0]).toBeLessThanOrEqual(time[0]);
      expect(actual.time.at(-1)!).toBeGreaterThanOrEqual(time.at(-1)!);
      expect(actual.current('O1:1')[0]).toBeLessThan(0);
      expect(actual.current('O1:2')[0]).toBeGreaterThan(0);
      const difference = (positive: number[], negative: number[]) => positive.map((v, i) => v - negative[i]);
      const signals = [
        { name: 'v1', reference: difference(vector('v(input)'), vector('v(ref1)')), measured: difference(actual.voltage('input'), actual.voltage('ref1')) },
        { name: 'v2', reference: difference(vector('v(output)'), vector('v(ref2)')), measured: difference(actual.voltage('output'), actual.voltage('ref2')) },
        { name: 'i1', reference: vector('v(o1#i1)'), measured: actual.current('O1:1') },
        { name: 'i2', reference: vector('v(o1#i2)'), measured: actual.current('O1:2') },
      ];
      for (const { name, reference, measured } of signals) {
        expect(reference).toHaveLength(time.length);
        let max = 0;
        let sum = 0;
        let j = 1;
        for (let i = 0; i < time.length; i++) {
          while (j < actual.time.length - 1 && actual.time[j] < time[i]) j++;
          const fraction = (time[i] - actual.time[j - 1]) / (actual.time[j] - actual.time[j - 1]);
          const a = measured[j - 1];
          const b = measured[j];
          const error = Math.abs(a + fraction * (b - a) - reference[i]);
          max = Math.max(max, error);
          sum += error * error;
        }
        const peak = Math.max(...reference.map(Math.abs));
        expect(peak).toBeGreaterThan(0);
        const rms = Math.sqrt(sum / time.length) / peak;
        console.info('LTRA four-terminal transient', name, { samples: time.length, peak, minimum: Math.min(...reference), maximum: Math.max(...reference), max: max / peak, rms });
        expect(max / peak).toBeLessThanOrEqual(0.01);
        expect(rms).toBeLessThanOrEqual(0.005);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
