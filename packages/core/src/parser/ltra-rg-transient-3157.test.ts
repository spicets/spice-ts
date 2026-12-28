// SPDX-License-Identifier: MIT
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT decks. Native reference: ngspice-47,
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/ltra/ltraload.c
const deck = (source: string, length: number, load: number) => `Self authored distributed RG transient
V1 src ref1 ${source}
VREF1 ref1 0 0.3
VREF2 ref2 0 -0.2
RS src p 50
O1 p ref1 out ref2 line
RL out ref2 ${load}
.model line LTRA(R=100 G=0.01 L=0 C=0 LEN=${length})
.save v(src) v(ref1) v(ref2) v(p) v(out) i(v1) i(vref1) i(vref2) v(o1#i1) v(o1#i2)
.tran 0.1n 30n 0 0.1n
.end
`;
const cases = [
  ['pulse matched', 'PULSE(0 1 1n 1n 1n 5n 20n)', 1, 100],
  ['pwl mismatched', 'PWL(0 0 1n 0 2n 1 8n 1 9n -0.5 15n 0)', 2, 50],
] as const;
const native = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
const hasNative = native.status === 0 && /ngspice-47\b/.test(native.stdout);

describe('distributed RG transient', () => {
  it('public simulate admits the native pulse case', async () => {
    const result = (await simulate(deck(cases[0][1], cases[0][2], cases[0][3]))).transient!;
    expect(result.time.length).toBeGreaterThan(2);
    expect(Math.max(...result.voltage('out')) - result.voltage('ref2')[0]).toBeGreaterThan(0.1);
  });

  it.each([0.00001, 1, 20])('has finite zero and DC limits at length %s', async length => {
    const zero = (await simulate(deck('0', length, 50))).transient!;
    const dc = await simulate(deck('1', length, 50).replace('.tran 0.1n 30n 0 0.1n', '.op'));
    const transient = (await simulate(deck('1', length, 50))).transient!;
    for (const n of ['p', 'out']) {
      expect(Array.from(zero.voltage(n)).every(Number.isFinite)).toBe(true);
      for (const v of transient.voltage(n)) expect(Math.abs(v - dc.dc!.voltage(n))).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(v));
    }
    expect(Math.abs(zero.voltage('p')[0] - 0.3)).toBeLessThanOrEqual(1e-12 + 1e-6 * 0.3);
    expect(Math.abs(zero.voltage('out')[0] + 0.2)).toBeLessThanOrEqual(1e-12 + 1e-6 * 0.2);
  });
});

describe.skipIf(!hasNative)('ngspice-47 identical-deck transient oracle', () => {
  it.each(cases)('%s', async (_label, source, length, load) => {
    const dir = mkdtempSync(join(tmpdir(), 'ltra-rg-3157-'));
    try {
      const text = deck(source, length, load);
      writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
      writeFileSync(join(dir, 'deck.cir'), text);
      const run = () => { execFileSync('ngspice', ['-b', '-r', 'out.raw', 'deck.cir'], { cwd: dir, stdio: 'pipe' }); return readFileSync(join(dir, 'out.raw'), 'utf8'); };
      const raw = run();
      expect(run().split('Values:')[1]).toBe(raw.split('Values:')[1]);
      const [header, body] = raw.split('Values:');
      const names = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
      const flat = body.trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
      expect(flat.length % names.length).toBe(0);
      const vector = (name: string) => { const index = names.indexOf(name); expect(index).toBeGreaterThanOrEqual(0); return flat.filter((_, i) => i % names.length === index); };
      const time = vector('time');
      const result = (await simulate(text)).transient!;
      expect(time.length).toBeGreaterThan(2);
      expect(result.time[0]).toBeGreaterThanOrEqual(time[0]);
      expect(result.time[result.time.length - 1]).toBeLessThanOrEqual(time[time.length - 1] + 1e-20);
      const signals = [
        ...['src', 'ref1', 'ref2', 'p', 'out'].map(name => ({ name: `v(${name})`, values: result.voltage(name) })),
        ...['v1', 'vref1', 'vref2'].map(name => ({ name: `i(${name})`, values: result.current(name) })),
        { name: 'v(o1#i1)', values: result.current('O1:1') }, { name: 'v(o1#i2)', values: result.current('O1:2') },
      ];
      for (const signal of signals) {
        const ref = vector(signal.name);
        let j = 1, max = 0, sum = 0;
        for (let i = 0; i < result.time.length; i++) {
          const t = result.time[i];
          while (j < time.length - 1 && time[j] < t) j++;
          const fraction = Math.max(0, Math.min(1, (t - time[j - 1]) / (time[j] - time[j - 1])));
          const expected = ref[j - 1] + fraction * (ref[j] - ref[j - 1]);
          const error = Math.abs(signal.values[i] - expected);
          max = Math.max(max, error); sum += error * error;
          expect(error, `${signal.name} t=${t}`).toBeLessThanOrEqual(1e-12 + 1e-6 * Math.abs(expected));
        }
        console.info('RG transient', _label, signal.name, { samples: result.time.length, max, rms: Math.sqrt(sum / result.time.length) });
      }
      const p = result.voltage('p'), src = result.voltage('src'), out = result.voltage('out'), ref2 = result.voltage('ref2');
      const i1 = result.current('O1:1'), i2 = result.current('O1:2');
      let kcl = 0;
      for (let i = 0; i < result.time.length; i++) {
        kcl = Math.max(kcl, Math.abs(i1[i] - (src[i] - p[i]) / 50), Math.abs(i2[i] + (out[i] - ref2[i]) / load));
      }
      console.info('RG transient KCL', _label, { max: kcl });
      expect(kcl).toBeLessThanOrEqual(1e-12);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
