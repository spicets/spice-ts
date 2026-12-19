// SPDX-License-Identifier: MIT
// Self-authored decks. Oracle: ngspice-47, identical deck, ngspice -b -r out.raw input.cir.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parse } from './index.js';

const deck = (fields: string) => `BJT repeated IC
VCC supply 0 2
RC supply c 1k
RB b 0 10k
Q1 c b 0 QMOD ${fields}
.model QMOD NPN(IS=1e-14 BF=100 CJE=1n CJC=1n)
.save v(c) v(b) i(vcc)
.tran 1n 20n uic
.end
`;

const cases = [
  { fields: 'IC=0.1,0.2 IC=0.3,1', final: 'IC=0.3,1', first: 'IC=0.1,0.2' },
  { fields: 'IC=0.3,1 IC=0.1,0.2', final: 'IC=0.1,0.2', first: 'IC=0.3,1' },
  { fields: 'M=1 IC 0.1 0.2 iC=0.3,1', final: 'M=1 IC=0.3,1', first: 'M=1 IC=0.1,0.2' },
  { fields: 'IC=0.1,0.2 IC 0.3 1', final: 'IC=0.3,1', first: 'IC=0.1,0.2' },
  { fields: 'IC=0.1,0.2 IC=0.3', final: 'IC=0.3,0.2', first: 'IC=0.1,0.2' },
];

function native(text: string): Record<string, number[]> {
  const dir = mkdtempSync(join(tmpdir(), 'bjt-repeated-ic-'));
  try {
    writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
    const path = join(dir, 'input.cir');
    const raw = join(dir, 'out.raw');
    writeFileSync(path, text);
    execFileSync('ngspice', ['-b', '-r', raw, path], { cwd: dir, stdio: 'pipe' });
    const [header, values] = readFileSync(raw, 'utf8').split('Values:');
    const names = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
    const data = Object.fromEntries(names.map(name => [name, [] as number[]]));
    const lines = values.trim().split('\n').filter(line => line.trim());
    lines.forEach((line, i) => data[names[i % names.length]].push(Number(line.trim().split(/\s+/).at(-1))));
    return data;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('BJT repeated IC', () => {
  it.each(cases)('uses the last vector components for $fields', async ({ fields, final, first }) => {
    const input = deck(fields);
    expect(parse(input).toNetlist()).toContain(final.match(/IC=[^ ]+/)![0]);
    const result = await simulate(input);
    const baseline = await simulate(deck(final));
    const prior = await simulate(deck(first));
    for (const node of ['b', 'c']) {
      expect(result.transient!.voltage(node)).toEqual(baseline.transient!.voltage(node));
    }
    expect(Math.abs(result.transient!.voltage('b')[0] - prior.transient!.voltage('b')[0])).toBeGreaterThan(0.1);
  });

  it.each(['IC= IC=0.2,1', 'IC=bad IC=0.2,1', 'IC=0.1,1 IC=', 'IC=0.1,1 IC=bad', 'IC=0.1,1 IC=1,2,3'])
  ('rejects malformed %s with line context', async fields => {
    await expect(simulate(deck(fields))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 5, context: `Q1 c b 0 QMOD ${fields}` });
  });
});

const available = /ngspice-47\b/.test(spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).stdout ?? '');
describe.skipIf(!available)('ngspice-47 identical-deck oracle', () => {
  it.each(cases)('matches the first native point for $fields', async ({ fields }) => {
    const reference = native(deck(fields));
    const result = (await simulate(deck(fields))).transient!;
    expect(result.time[0]).toBeCloseTo(reference.time[0], 20);
    for (const [actual, expected] of [
      [result.voltage('c')[0], reference['v(c)'][0]],
      [result.voltage('b')[0], reference['v(b)'][0]],
      [result.current('VCC')[0], reference['i(vcc)'][0]],
    ]) expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(expected));
  });
});
