// SPDX-License-Identifier: MIT
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTitleless as parse } from './index.js';
import { VoltageSource } from '../devices/voltage-source.js';
import { CurrentSource } from '../devices/current-source.js';
import { simulate } from '../simulate.js';

// Native parser: ngspice-47 src/spicelib/parser/inpeval.c, INPevaluate.
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inpeval.c
// Decks below are self-authored, MIT licensed.
function waveform(card: string) {
  const source = parse(card).compile().devices[0];
  if (!(source instanceof VoltageSource) && !(source instanceof CurrentSource)) throw new Error('Expected independent source');
  return source.waveform;
}

describe('PWL option native literals', () => {
  it.each(['V', 'I'])('%s source reads TD and R with native scale semantics', kind => {
    expect(waveform(`${kind}1 x 0 PWL(0 0 1m 1 2m 0) TD=1m5 R=1m5`)).toMatchObject({
      type: 'pwl', delay: 0.001, repeat: 0.001,
    });
  });

  it.each(['V', 'I'])('%s source retains numeric and validation behavior', kind => {
    const card = (options: string) => `${kind}1 x 0 PWL(0 0 1m 1 2m 0) ${options}`;
    expect(waveform(card('TD=-1m5'))).toMatchObject({ delay: -0.001 });
    expect(waveform(card('TD=2e-3seconds R=1e-3seconds'))).toMatchObject({ delay: 0.002, repeat: 0.001 });
    expect(waveform(card('TD=1m TD=2m R=0 R=1m'))).toMatchObject({ delay: 0.002, repeat: 0.001 });
    expect(waveform(card('R=0 R=-1'))).not.toHaveProperty('repeat');
    expect(waveform(card('TD={d} R={r}') + '\n.param d=1m r=1m')).toMatchObject({ delay: 0.001, repeat: 0.001 });
    expect(() => waveform(card('TD='))).toThrow(/requires a value/);
    expect(() => waveform(card('R='))).toThrow(/requires a value/);
    expect(() => waveform(card('R=0.5m'))).toThrow(/does not match any time point/);
    expect(() => waveform(card('R=2m'))).toThrow(/must be smaller/);
    expect(waveform(`${kind}1 x 0 PWL(0 0 1m5 1 2m 0)`)).toMatchObject({ points: [{ time: 0, value: 0 }, { time: 0.001, value: 1 }, { time: 0.002, value: 0 }] });
  });
});

const nativeVersion = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
const hasNative = nativeVersion.status === 0 && /ngspice-47\b/.test(nativeVersion.stdout);

describe.skipIf(!hasNative)('ngspice-47 PWL option transient oracle', () => {
  it.each(['V', 'I'])('%s source agrees with ngspice for TD, R and both', async kind => {
    for (const options of ['TD=1m5', 'R=1m5', 'TD=1m5 R=1m5']) {
      const deck = `PWL option RC oracle\n${kind}1 ${kind === 'V' ? 'in 0' : '0 in'} PWL(0 0 1m 1 2m 0) ${options}\nR1 in out 1k\nR2 out 0 1k\nC1 out 0 100n\n.tran 1u 5m 0 1u\n.end\n`;
      const dir = mkdtempSync(join(tmpdir(), 'pwl-options-'));
      try {
        writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
        writeFileSync(join(dir, 'deck.cir'), deck);
        execFileSync('ngspice', ['-b', '-r', 'out.raw', 'deck.cir'], { cwd: dir, stdio: 'pipe' });
        const raw = readFileSync(join(dir, 'out.raw'), 'utf8').split('Values:');
        const names = raw[0].split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
        const values = raw[1].trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
        expect(values.length % names.length).toBe(0);
        const vector = (name: string) => values.filter((_, i) => i % names.length === names.indexOf(name));
        const times = vector('time');
        const reference = vector('v(out)');
        const actual = (await simulate(deck)).transient!;
        const measured = actual.voltage('out');
        expect(times.length).toBeGreaterThan(2);
        expect(reference).toHaveLength(times.length);
        expect(times[0]).toBeGreaterThanOrEqual(actual.time[0]);
        expect(times[times.length - 1]).toBeLessThanOrEqual(actual.time[actual.time.length - 1] + 1e-14);
        const peak = Math.max(...reference.map(Math.abs));
        expect(peak).toBeGreaterThan(0);
        let max = 0;
        let squared = 0;
        let j = 1;
        for (let i = 0; i < times.length; i++) {
          while (j < actual.time.length - 1 && actual.time[j] < times[i]) j++;
          const fraction = (times[i] - actual.time[j - 1]) / (actual.time[j] - actual.time[j - 1]);
          const error = (measured[j - 1] + fraction * (measured[j] - measured[j - 1]) - reference[i]) / peak;
          max = Math.max(max, Math.abs(error));
          squared += error * error;
        }
        console.info(`${kind} ${options}: max=${max} rms=${Math.sqrt(squared / times.length)} native=${times.length} spice-ts=${actual.time.length}`);
        expect(max).toBeLessThanOrEqual(1e-3);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
