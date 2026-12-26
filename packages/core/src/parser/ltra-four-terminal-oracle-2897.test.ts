// SPDX-License-Identifier: MIT
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Self-authored MIT netlists. Exactly these bytes are sent to both simulators.
const deck = (analysis: string, subcircuit: boolean, floating: boolean, shift = 0) => `Four terminal LTRA parity
VREF1 ref1 0 ${2 + shift}
${floating ? 'RANCHOR ref2 0 1k' : `VREF2 ref2 0 ${2.5 + shift}`}
VIN in ref1 DC 1 AC 1
${subcircuit ? 'X1 in ref1 out ref2 linecell\n.subckt linecell a b c d\nO1 a b c d line\n.ends linecell' : 'O1 in ref1 out ref2 line'}
RL out ref2 50
.model line LTRA(R=1 L=1u C=1n LEN=1)
${analysis}
.end
`;

type Complex = { re: number; im: number };
function native(text: string): Map<string, Complex[]> {
  const dir = mkdtempSync(join(tmpdir(), 'ltra-oracle-'));
  try {
    writeFileSync(join(dir, 'deck.cir'), text);
    execFileSync('ngspice', ['-b', '-r', 'out.raw', 'deck.cir'], {
      cwd: dir, stdio: 'pipe', env: { ...process.env, SPICE_ASCIIRAWFILE: '1' },
    });
    const [header, data] = readFileSync(join(dir, 'out.raw'), 'utf8').split('Values:');
    const names = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
    const cells = data.trim().split('\n').filter(line => line.trim()).map(line => {
      const [re, im = '0'] = line.trim().split(/\s+/).at(-1)!.split(',');
      return { re: Number(re), im: Number(im) };
    });
    expect(cells.length % names.length).toBe(0);
    return new Map(names.map((name, i) => [name, cells.filter((_, n) => n % names.length === i)]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const hasNative = /ngspice-47\b/.test(spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).stdout ?? '');
const rectangular = ({ magnitude, phase }: { magnitude: number; phase: number }): Complex => ({
  re: magnitude * Math.cos(phase * Math.PI / 180), im: magnitude * Math.sin(phase * Math.PI / 180),
});
function check(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-8 + 1e-6 * Math.abs(expected));
}

describe.skipIf(!hasNative)('four-terminal LTRA native parity (#2897)', () => {
  it.each([[false, false], [true, false], [false, true], [true, true]])
  ('matches ngspice OP, DC sweep and AC: subcircuit=%s floating=%s', async (subcircuit, floating) => {
    for (const analysis of ['.op', '.dc VIN 0 1 0.25', '.ac lin 3 1k 3k']) {
      const text = deck(analysis, subcircuit, floating);
      const ref = native(text);
      const result = await simulate(text);
      const expected = (name: string) => {
        const values = ref.get(name);
        expect(values, name).toBeDefined();
        return values!;
      };
      const errors: number[] = [];
      const compare = (a: number, b: number) => { errors.push(Math.abs(a - b)); check(a, b); };
      if (analysis === '.op') {
        for (const [pos, neg] of [['in', 'ref1'], ['out', 'ref2']]) {
          compare(result.dc!.voltage(pos) - result.dc!.voltage(neg), expected(`v(${pos})`)[0].re - expected(`v(${neg})`)[0].re);
        }
        compare(result.dc!.current('VIN'), expected('i(vin)')[0].re);
        if (!subcircuit) for (const [branch, name] of [['O1:1', 'v(o1#i1)'], ['O1:2', 'v(o1#i2)']]) compare(result.dc!.current(branch), expected(name)[0].re);
      } else if (analysis.startsWith('.dc')) {
        for (const [pos, neg] of [['in', 'ref1'], ['out', 'ref2']]) {
          const p = result.dcSweep!.voltage(pos), n = result.dcSweep!.voltage(neg);
          expected(`v(${pos})`).forEach((value, i) => compare(p[i] - n[i], value.re - expected(`v(${neg})`)[i].re));
        }
        expected('i(vin)').forEach((value, i) => compare(result.dcSweep!.current('VIN')[i], value.re));
        if (!subcircuit) for (const [branch, name] of [['O1:1', 'v(o1#i1)'], ['O1:2', 'v(o1#i2)']]) {
          expected(name).forEach((value, i) => compare(result.dcSweep!.current(branch)[i], value.re));
        }
      } else {
        for (const [pos, neg] of [['in', 'ref1'], ['out', 'ref2']]) {
          const p = result.ac!.voltage(pos).map(rectangular), n = result.ac!.voltage(neg).map(rectangular);
          expected(`v(${pos})`).forEach((value, i) => {
            const other = expected(`v(${neg})`)[i];
            compare(p[i].re - n[i].re, value.re - other.re);
            compare(p[i].im - n[i].im, value.im - other.im);
          });
        }
        const current = result.ac!.current('VIN').map(rectangular);
        expected('i(vin)').forEach((value, i) => { compare(current[i].re, value.re); compare(current[i].im, value.im); });
        if (!subcircuit) for (const [branch, name] of [['O1:1', 'v(o1#i1)'], ['O1:2', 'v(o1#i2)']]) {
          const currents = result.ac!.current(branch).map(rectangular);
          expected(name).forEach((value, i) => { compare(currents[i].re, value.re); compare(currents[i].im, value.im); });
        }
      }
      console.info('LTRA native errors', { subcircuit, floating, analysis, count: errors.length, max: Math.max(...errors), rms: Math.sqrt(errors.reduce((s, v) => s + v * v, 0) / errors.length) });
    }
  });

  it('preserves both port differences and currents under a common-mode shift', async () => {
    for (const analysis of ['.op', '.dc VIN 0 1 0.25', '.ac lin 3 1k 3k']) {
      const original = await simulate(deck(analysis, false, false));
      const shifted = await simulate(deck(analysis, false, false, 1));
      if (analysis === '.op') {
        for (const [p, n] of [['in', 'ref1'], ['out', 'ref2']]) check(original.dc!.voltage(p) - original.dc!.voltage(n), shifted.dc!.voltage(p) - shifted.dc!.voltage(n));
        for (const name of ['VIN', 'O1:1', 'O1:2']) check(original.dc!.current(name), shifted.dc!.current(name));
      } else if (analysis.startsWith('.dc')) {
        for (const [p, n] of [['in', 'ref1'], ['out', 'ref2']]) original.dcSweep!.voltage(p).forEach((v, i) => check(v - original.dcSweep!.voltage(n)[i], shifted.dcSweep!.voltage(p)[i] - shifted.dcSweep!.voltage(n)[i]));
        for (const name of ['VIN', 'O1:1', 'O1:2']) original.dcSweep!.current(name).forEach((v, i) => check(v, shifted.dcSweep!.current(name)[i]));
      } else {
        for (const name of ['in', 'ref1', 'out', 'ref2']) expect(original.ac!.voltage(name)).toEqual(shifted.ac!.voltage(name));
        for (const name of ['VIN', 'O1:1', 'O1:2']) expect(original.ac!.current(name)).toEqual(shifted.ac!.current(name));
      }
    }
  });

  it('keeps the common-reference operating point equal to ngspice', async () => {
    const text = deck('.op', false, false).replace('VREF2 ref2 0 2.5\n', '').replaceAll('ref2', 'ref1');
    const ref = native(text);
    const dc = (await simulate(text)).dc!;
    check(dc.voltage('out') - dc.voltage('ref1'), ref.get('v(out)')![0].re - ref.get('v(ref1)')![0].re);
    check(dc.current('O1:1'), ref.get('v(o1#i1)')![0].re);
    check(dc.current('O1:2'), ref.get('v(o1#i2)')![0].re);
  });
});
