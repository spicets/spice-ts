// SPDX-License-Identifier: MIT
// Self-authored decks. ngspice-47 BSD-3-Clause TRA assignments:
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/tra/traparam.c
// TD precedence and F/NL defaults: tratemp.c and trasetup.c in the same directory.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parseTitleless as parse } from './index.js';

it('simulates a native lossless line with repeated delay assignments', async () => {
  const deck = `Self-authored MIT repeated TD lossless line probe
V1 in 0 PULSE(0 1 0 1n 1n 100n 200n)
T1 in 0 out 0 Z0=50 TD=1n TD=5n
R1 out 0 50
.tran 1n 20n
.control
run
print v(out)
quit
.endc
.end`;
  const result = await simulate(deck);
  expect(result.transient!.voltage('out').at(-1)).toBeCloseTo(1, 8);
});

const cases = [
  ['TD', '1n', '5n', 'TD=5n', 5e-9, 1, 1],
  ['TD', '5n', '1n', 'TD=1n', 1e-9, 1, 1],
  ['F', '50meg', '250meg', 'F=250meg', 1e-9, 1, 1],
  ['F', '250meg', '50meg', 'F=50meg', 5e-9, 1, 1],
  ['NL', '1', '5', 'NL=5', 5e-9, 1, 1],
  ['NL', '5', '1', 'NL=1', 1e-9, 1, 1],
  ['REL', '.25', '.5', 'TD=5n REL=.5', 5e-9, .5, 1],
  ['REL', '.5', '.25', 'TD=5n REL=.25', 5e-9, .25, 1],
  ['ABS', '.25', '.5', 'TD=5n ABS=.5', 5e-9, 1, .5],
  ['ABS', '.5', '.25', 'TD=5n ABS=.25', 5e-9, 1, .25],
] as const;

const assignment = (key: string, value: string, space: boolean) => `${key}${space ? ' ' : '='}${value}`;
const parameters = (key: string, first: string, last: string, space: boolean) =>
  `${key === 'REL' || key === 'ABS' ? 'TD=5n ' : ''}${assignment(key, first, space)} ${assignment(key, last, space)}`;
const deck = (p: string) => `MIT repeated lossless T scalars
V1 in 0 PULSE(0 1 0 1n 1n 100n 200n)
T1 in 0 out 0 Z0=50 ${p}
R1 out 0 50
.tran 50p 12n 0 50p
.end`;

it.each(cases.flatMap(c => [false, true].map(space => [...c, space] as const)))(
  'resolves %s repeated %s then %s', (key, first, last, _single, delay, relativeTolerance, absoluteTolerance, space) => {
    const line = parse(`T1 in 0 out 0 Z0=50 ${parameters(key, first, last, space)}`).compile().devices[0];
    expect(line).toMatchObject({ delay, relativeTolerance, absoluteTolerance });
  },
);

it.each(['TD=1n TD=5n F=1g F=2g NL=1 NL=2', 'F=1g F=2g NL=1 NL=2 TD=1n TD=5n'])(
  'keeps explicit TD precedence in %s', p => {
    expect(parse(`T1 in 0 out 0 Z0=50 ${p}`).compile().devices[0]).toMatchObject({ delay: 5e-9 });
  },
);

it.each(['TD=1n TD', 'TD=1n TD BOGUS', 'TD=1n TD=1e999', 'TD=1n BOGUS=2', 'TD=1n IC=1 IC=2'])(
  'retains contextual rejection for %s', p => {
    expect(() => parse(`V1 in 0 0\nT1 in 0 out 0 Z0=50 ${p}`)).toThrowError(
      expect.objectContaining({ name: 'ParseError', line: 2, context: expect.stringContaining('T1') }),
    );
  },
);

const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
const available = version.status === 0 && /ngspice-47\b/.test(version.stdout);

describe.skipIf(!available)('ngspice-47 identical-deck oracle', () => {
  it.each(cases.flatMap(c => [false, true].map(space => [...c, space] as const)))(
    'matches repeated and final %s assignments %s then %s', async (key, first, last, single, _delay, relativeTolerance, absoluteTolerance, space) => {
      const dir = mkdtempSync(join(tmpdir(), 't-repeat-'));
      try {
        writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
        const run = (p: string) => {
          const input = join(dir, 'deck.cir');
          const raw = join(dir, 'out.raw');
          writeFileSync(input, deck(p));
          const output = execFileSync('ngspice', ['-b', '-r', raw, input], { cwd: dir, encoding: 'utf8' });
          expect(output).not.toMatch(/error|unknown parameter/i);
          const text = readFileSync(raw, 'utf8');
          const [header, data] = text.split('Values:');
          const names = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
          const values = data.trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
          const time = values.filter((_, i) => i % names.length === names.indexOf('time'));
          const voltage = values.filter((_, i) => i % names.length === names.indexOf('v(out)'));
          expect(time.length).toBeGreaterThan(2);
          return { time, voltage };
        };
        const repeated = parameters(key, first, last, space);
        const reference = run(repeated);
        expect(run(single)).toEqual(reference);
        if (key === 'TD') {
          const index = reference.time.findIndex(time => time >= 3e-9 && time < 3.1e-9);
          expect(index).toBeGreaterThanOrEqual(0);
          expect(reference.voltage[index]).toBeCloseTo(last === '1n' ? 1 : 0, 8);
          console.info(`TD ${last}: v(out) at ${reference.time[index]} s = ${reference.voltage[index]} V`);
        }
        const actual = (await simulate(deck(repeated))).transient!;
        const signal = actual.voltage('out');
        let count = 0;
        let max = 0;
        let squared = 0;
        for (let i = 0; i < reference.time.length; i++) {
          const index = actual.time.findIndex(time => Math.abs(time - reference.time[i]) < 1e-20);
          if (index < 0) continue;
          const expected = reference.voltage[i];
          const error = Math.abs(signal[index] - expected);
          expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(expected));
          max = Math.max(max, error);
          squared += error * error;
          count++;
        }
        expect(count).toBeGreaterThan(10);
        console.info(`${key} ${first} ${last} whitespace=${space}: matched ${count}/${reference.time.length}, max ${max} V RMS ${Math.sqrt(squared / count)} V, grid loss ${reference.time.length - count}`);
        if (key === 'REL' || key === 'ABS') {
          const show = deck(repeated).replace('.end', '.control\nop\nshow t1\nquit\n.endc\n.end');
          writeFileSync(join(dir, 'show.cir'), show);
          const result = execFileSync('ngspice', ['-b', join(dir, 'show.cir')], { cwd: dir, encoding: 'utf8' });
          expect(result).toMatch(new RegExp(`rel\\s+${relativeTolerance}\\b`));
          expect(result).toMatch(new RegExp(`abs\\s+${absoluteTolerance}\\b`));
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.each(['TD=1n TD=5n F=1g F=2g NL=1 NL=2', 'F=1g F=2g NL=1 NL=2 TD=1n TD=5n'])(
    'matches native TD precedence for %s', async p => {
      const dir = mkdtempSync(join(tmpdir(), 't-precedence-'));
      try {
        writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
        const run = (parameters: string) => {
          writeFileSync(join(dir, 'deck.cir'), deck(parameters));
          execFileSync('ngspice', ['-b', '-r', 'out.raw', 'deck.cir'], { cwd: dir, stdio: 'pipe' });
          return readFileSync(join(dir, 'out.raw'), 'utf8').split('Values:')[1];
        };
        expect(run(p)).toEqual(run('TD=5n'));
        const actual = (await simulate(deck(p))).transient!;
        const single = (await simulate(deck('TD=5n'))).transient!;
        expect(actual.time).toEqual(single.time);
        expect(actual.voltage('out')).toEqual(single.voltage('out'));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
