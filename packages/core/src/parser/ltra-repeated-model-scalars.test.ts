// SPDX-License-Identifier: MIT
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parseLtraModelCard } from './transmission-line-parser.js';
import { simulate } from '../simulate.js';

// Self-authored MIT netlists. Both simulators receive the identical deck.
// ngspice-47: src/spicelib/devices/ltra/ltrampar.c, ltraask.c and ltraset.c.
const deck = (model: string, analysis = '.op') => `LTRA scalar precedence
V1 in 0 DC 1 AC 1
O1 in 0 out 0 lm
RL out 0 50
.model lm LTRA ${model}
${analysis}
.end
`;
const hasNative = /ngspice-47\b/.test(spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).stdout ?? '');
const near = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-10 + 1e-8 * Math.abs(expected));
};

type Complex = { re: number; im: number };
function native(text: string): Map<string, Complex[]> {
  const dir = mkdtempSync(join(tmpdir(), 'ltra-scalars-'));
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

const cases = [
  ['R', '1', '2', 2], ['L', '2u', '1u', 1e-6], ['G', '1u', '2u', 2e-6],
  ['C', '200p', '100p', 1e-10], ['LEN', '2', '1', 1], ['REL', '2', '3', 3],
  ['COMPACTREL', '0.1', '0.2', 0.2], ['COMPACTABS', '1e-10', '1e-11', 1e-11],
] as const;
const base = 'R=2 L=1u G=0 C=100p LEN=1';

describe('repeated LTRA numeric model parameters', () => {
  it('uses the final R assignment for the public parse and operating point', async () => {
    const result = await simulate(parse(deck('R=1 R=2 L=1u C=100p LEN=1')));
    near(result.dc!.voltage('out'), 50 / 52);
  });

  it.each(cases)('retains the last %s value, case-insensitively', (key, first, last, expected) => {
    const card = (values: string) => parseLtraModelCard(`.model lm LTRA ${values}`.split(' '), 1).params;
    expect(card(`${key}=${first} ${key.toLowerCase()}=${last}`)[key]).toBe(expected);
    expect(card(`${key}=${last} ${key.toLowerCase()}=${first}`)[key]).toBe(card(`${key}=${first}`)[key]);
    expect(card(`${key}=${last}`)[key]).toBe(expected);
  });

  it.each(['R=bogus R=2', 'R=1e999 R=2', 'R=2 R=bogus', 'R=2 R=1e999'])
  ('rejects invalid assignments even if overwritten: %s', model => {
    expect(() => parse(deck(`${model} L=1u C=100p LEN=1`))).toThrow(/Invalid value/);
  });
  it.each(['2e+', '2e-', '2E+', '2E-', '2d+', '2d-', '2D+', '2D-'].flatMap(literal => [
    `R=${literal}`, `R=${literal} R=4`, `R=4 R=${literal}`,
  ]))('rejects malformed exponent signs in every assignment position: %s', assignments => {
    expect(() => parseLtraModelCard(`.model lm LTRA ${assignments}`.split(' '), 1))
      .toThrow(/Invalid value/);
  });

  it('retains unknown parameter diagnostics and selector last-wins', () => {
    expect(() => parse(deck(`${base} MYSTERY=1`))).toThrow(/Unsupported LTRA model parameter/);
    expect(parseLtraModelCard('.model lm LTRA STEPLIMIT NOSTEPLIMIT LININTERP QUADINTERP'.split(' '), 1).params)
      .toEqual({ NOSTEPLIMIT: 1, QUADINTERP: 1 });
  });
});

describe.skipIf(!hasNative)('ngspice-47 LTRA repeated scalar oracle', () => {
  it.each(cases)('matches native final-only model %s in both orders', (key, first, last, expected) => {
    for (const [a, b] of [[first, last], [last, first]]) {
      // ngspice supports nonzero G only for its RG line, not an RLC line.
      const defaults = key === 'G' ? 'R=2 L=0 C=0 LEN=1'
        : base.split(' ').filter(token => !token.startsWith(`${key}=`)).join(' ');
      const query = (assignment: string) => {
        const text = deck(`${defaults} ${assignment}`, `.control\nop\nprint @lm[${key.toLowerCase()}]\n.endc`);
        const output = execFileSync('ngspice', ['-b'], { input: text, encoding: 'utf8', stdio: 'pipe' });
        const match = output.match(new RegExp(`@lm\\[${key.toLowerCase()}\\]\\s*=\\s*([^\\s]+)`, 'i'));
        expect(match).not.toBeNull();
        return Number(match![1]);
      };
      const value = query(`${key}=${a} ${key.toLowerCase()}=${b}`);
      expect(value).toBe(query(`${key}=${b}`));
      if (b === last) expect(value).toBe(expected);
    }
  });

  it.each([
    ['R=1 R=2 L=1u C=100p LEN=1', 'R=2 L=1u C=100p LEN=1'],
    ['R=2 R=4 L=1u C=100p LEN=1 LEN=3', 'R=4 L=1u C=100p LEN=3'],
  ])('matches native OP for repeated and final assignments', async (repeated, final) => {
    const refs = [native(deck(repeated)), native(deck(final))];
    const results = await Promise.all([simulate(parse(deck(repeated))), simulate(parse(deck(final)))]);
    for (const [i, result] of results.entries()) {
      near(result.dc!.voltage('out'), refs[i].get('v(out)')![0].re);
      near(result.dc!.current('V1'), refs[i].get('i(v1)')![0].re);
      near(refs[0].get('v(out)')![0].re, refs[1].get('v(out)')![0].re);
      console.info('LTRA OP', { model: i === 0 ? repeated : final, native: refs[i].get('v(out)')![0].re, actual: result.dc!.voltage('out'), nativeCurrent: refs[i].get('i(v1)')![0].re, actualCurrent: result.dc!.current('V1') });
    }
  });

  it('matches the native AC L/C-sensitive output', async () => {
    const repeated = 'R=2 L=2u L=1u C=200p C=100p LEN=1';
    const final = 'R=2 L=1u C=100p LEN=1';
    const analysis = '.ac lin 3 1meg 3meg';
    const refs = [native(deck(repeated, analysis)), native(deck(final, analysis))];
    const results = await Promise.all([simulate(parse(deck(repeated, analysis))), simulate(parse(deck(final, analysis)))]);
    for (const [i, result] of results.entries()) {
      for (const [j, value] of result.ac!.voltage('out').entries()) {
        const radians = value.phase * Math.PI / 180;
        near(value.magnitude * Math.cos(radians), refs[i].get('v(out)')![j].re);
        near(value.magnitude * Math.sin(radians), refs[i].get('v(out)')![j].im);
        near(refs[0].get('v(out)')![j].re, refs[1].get('v(out)')![j].re);
        near(refs[0].get('v(out)')![j].im, refs[1].get('v(out)')![j].im);
      }
    }
  });
});
