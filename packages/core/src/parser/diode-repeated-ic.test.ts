// SPDX-License-Identifier: MIT
// Self-authored decks. ngspice-47 DIOparam assigns each IC to DIOinitCond:
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/dio/dioparam.c
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (fields: string) => `diode repeated IC
V1 in 0 0.1
R1 in out 1k
D1 out 0 DM ${fields}
.model DM D(IS=1e-14 N=1)
.save v(out) i(v1) @d1[ic]
.op
.end
`;

const cases = [
  { fields: 'IC=0.1 IC=0.2', ic: 0.2 },
  { fields: 'IC=0.2 IC=0.1', ic: 0.1 },
  { fields: 'IC=0.1 IC=0.2 IC=-0.3', ic: -0.3 },
  { fields: 'iC=0.2 Ic=0.1', ic: 0.1 },
  { fields: 'AREA=1 IC 0.1 IC 0.2', ic: 0.2 },
  { fields: 'IC=0.1 IC 0.2', ic: 0.2 },
  { fields: 'IC=0.1 IC=0.2 IC 0.1', ic: 0.1 },
  { fields: 'IC=0.2', ic: 0.2 },
];

function native(text: string): number[] {
  const dir = mkdtempSync(join(tmpdir(), 'diode-repeated-ic-'));
  try {
    writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
    const path = join(dir, 'input.cir');
    const raw = join(dir, 'out.raw');
    writeFileSync(path, text);
    execFileSync('ngspice', ['-b', '-r', raw, path], { cwd: dir, stdio: 'pipe' });
    const [header, values] = readFileSync(raw, 'utf8').split('Values:');
    const names = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
    const numbers = values.trim().split('\n').map(line => Number(line.trim().split(/\s+/).at(-1)));
    return ['v(out)', 'i(v1)', 'i(@d1[ic])'].map(name => numbers[names.indexOf(name)]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('diode repeated IC', () => {
  it.each(cases)('stores the last assignment and runs OP: $fields', async ({ fields, ic }) => {
    const text = deck(fields);
    expect(parse(text).toNetlist()).toContain(`IC=${ic}`);
    const result = await simulate(text);
    const baseline = await simulate(deck(''));
    expect(result.dc!.voltage('out')).toBe(baseline.dc!.voltage('out'));
    expect(result.dc!.current('V1')).toBe(baseline.dc!.current('V1'));
  });

  it.each(['IC= IC=0.2', 'IC=bad IC=0.2', 'IC=1e999 IC=0.2', 'IC=0.1 IC=', 'IC=0.1 IC=NaN', 'IC=0.1 IC=1e999', 'IC=0.1 IC'])
  ('rejects invalid %s with original line context', async fields => {
    await expect(simulate(deck(fields))).rejects.toMatchObject({
      code: 'PARSE_ERROR', line: 4, context: `D1 out 0 DM ${fields}`,
    });
  });
});

const available = /ngspice-47\b/.test(spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).stdout ?? '');
describe.skipIf(!available)('ngspice-47 identical-deck oracle', () => {
  it.each(cases)('compares IC and OP for $fields', async ({ fields, ic }) => {
    const text = deck(fields);
    const [voltage, current, storedIc] = native(text);
    const result = await simulate(text);
    const actual = [result.dc!.voltage('out'), result.dc!.current('V1')];
    expect(storedIc).toBe(ic);
    expect(parse(text).toNetlist()).toContain(`IC=${storedIc}`);
    for (const [i, reference] of [voltage, current].entries()) {
      expect(Math.abs(actual[i] - reference)).toBeLessThanOrEqual(1e-10 + 1e-10 * Math.abs(reference));
    }
    console.info(JSON.stringify({ fields, storedIc, reference: [voltage, current], actual }));
  });
});
