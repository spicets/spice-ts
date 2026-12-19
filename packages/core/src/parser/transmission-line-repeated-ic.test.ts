// SPDX-License-Identifier: MIT
// Self-authored deck. Native oracle: ngspice-47, ngspice -b -r out.raw deck.cir.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { simulate } from '../simulate.js';

const deck = (ic: string) => `Repeated IC
R1 a 0 50
T1 a 0 b 0 Z0=50 TD=1n ${ic}
R2 b 0 50
.tran 20p 2n 0 20p UIC
.end
`;

describe('repeated transmission-line IC', () => {
  it('uses the final vector for public parse and transient', async () => {
    const repeated = deck('IC=0,0,0,0 IC=1,0,2,0');
    const final = deck('IC=1,0,2,0');
    expect(parse(repeated).compile().devices.find(device => device.name === 'T1'))
      .toMatchObject({ initialConditions: [1, 0, 2, 0] });
    const actual = (await simulate(repeated)).transient!;
    const expected = (await simulate(final)).transient!;
    expect(actual.time).toEqual(expected.time);
    expect(actual.voltage('a')).toEqual(expected.voltage('a'));
    expect(actual.voltage('b')).toEqual(expected.voltage('b'));
    expect(actual.voltage('a')[0]).toBeCloseTo(1, 9);
    expect(actual.voltage('b')[0]).toBeCloseTo(0.5, 9);
  });

  it.each([
    ['IC=4,0.04 IC=1', [1, 0.04, 0, 0]],
    ['IC=4,0.04,3,0.03 IC=1', [1, 0.04, 3, 0.03]],
    ['IC 4 0.04 3 0.03 IC 1 0.02', [1, 0.02, 3, 0.03]],
    ['IC=4,0.04,3,0.03 IC=1 0.02,2', [1, 0.02, 2, 0.03]],
    ['IC 4,0.04 3,0.03 IC=1,0.02,2,0.03', [1, 0.02, 2, 0.03]],
    ['IC=1,0,2,0 IC=0,0,0,0', [0, 0, 0, 0]],
  ])('replaces earlier values: %s', (ic, initialConditions) => {
    expect(parse(deck(ic)).compile().devices.find(device => device.name === 'T1'))
      .toMatchObject({ initialConditions });
  });

  it.each(['IC=1 IC=', 'IC=1 IC=1,2,3,4,5', 'IC=1 IC=bad', 'IC=bad IC=1'])
    ('retains structured errors for %s', ic => {
      expect(() => parse(deck(ic))).toThrowError(expect.objectContaining({
        name: 'ParseError', line: 3, context: expect.stringContaining('T1'),
      }));
    });
});

const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
const nativeAvailable = version.status === 0 && /ngspice-47\b/.test(version.stdout);

describe.skipIf(!nativeAvailable)('repeated IC ngspice-47 identical-deck oracle', () => {
  it.each([
    'IC=0,0,0,0 IC=1,0,2,0',
    'IC=1,0,2,0 IC=0,0,0,0',
    'IC=4,0.04 IC=1',
    'IC=4,0.04,3,0.03 IC=1',
    'IC 4 0.04 3 0.03 IC 1 0.02',
    'IC=4,0.04,3,0.03 IC=1 0.02,2',
    'IC 4,0.04 3,0.03 IC=1,0.02,2,0.03',
  ])('matches native transient for %s', async ic => {
    const dir = mkdtempSync(join(tmpdir(), 'repeated-ic-'));
    try {
      writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
      const path = join(dir, 'deck.cir');
      const raw = join(dir, 'out.raw');
      writeFileSync(path, deck(ic));
      execFileSync('ngspice', ['-b', '-r', raw, path], { cwd: dir, stdio: 'pipe' });
      const [header, values] = readFileSync(raw, 'utf8').split('Values:');
      const names = header.split('\nVariables:')[1].trim().split('\n')
        .map(line => line.trim().split(/\s+/)[1]);
      const data = values.trim().split('\n').filter(line => line.trim())
        .map(line => Number(line.trim().split(/\s+/).at(-1)));
      const signal = (name: string) => data.filter((_, i) => i % names.length === names.indexOf(name));
      const time = signal('time');
      const actual = (await simulate(deck(ic))).transient!;
      expect(actual.time).toHaveLength(time.length);
      let maxError = 0;
      let sum = 0;
      for (let i = 0; i < time.length; i++) {
        expect(Math.abs(actual.time[i] - time[i])).toBeLessThan(1e-20);
        for (const node of ['a', 'b']) {
          const reference = signal(`v(${node})`)[i];
          const error = Math.abs(actual.voltage(node)[i] - reference);
          maxError = Math.max(maxError, error);
          sum += error * error;
          expect(error, `${ic} ${node} t=${time[i]}`).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(reference));
        }
      }
      expect(time.some(t => t < 1e-9)).toBe(true);
      expect(time.some(t => t > 1e-9)).toBe(true);
      console.info(`${ic}: ${time.length} matched points, max ${maxError} V, RMS ${Math.sqrt(sum / (2 * time.length))} V`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
