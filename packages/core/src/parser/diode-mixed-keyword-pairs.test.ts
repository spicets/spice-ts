// SPDX-License-Identifier: MIT
// Self-authored decks, run unchanged against ngspice-47 and spice-ts.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { diodeModelIndex, parseDiodeInstanceParams } from './diode-parser.js';

const deck = (fields: string, bias = 0.6, analysis = '.op') => `diode mixed pairs
Vd d 0 ${bias}
D1 d 0 DM ${fields}
.model DM D(IS=1e-14 N=1)
${analysis}
.end
`;

const nativeAvailable = /ngspice-47\b/.test(spawnSync('ngspice', ['--version'], { encoding: 'utf8' }).stdout ?? '');
function native(text: string): number[] {
  const dir = mkdtempSync(join(tmpdir(), 'diode-pairs-'));
  try {
    writeFileSync(join(dir, '.spiceinit'), 'set filetype=ascii\n');
    const path = join(dir, 'input.cir');
    const raw = join(dir, 'out.raw');
    writeFileSync(path, text);
    execFileSync('ngspice', ['-b', '-r', raw, path], { cwd: dir, stdio: 'pipe' });
    const [header, values] = readFileSync(raw, 'utf8').split('Values:');
    const variables = header.split('\nVariables:')[1].trim().split('\n').map(line => line.trim().split(/\s+/)[1]);
    const rows = values.trim().split('\n').filter(line => line.trim()).map(line => Number(line.trim().split(/\s+/).at(-1)));
    return rows.filter((_, i) => i % variables.length === variables.indexOf('i(vd)'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('diode mixed keyword pairs', () => {
  it('simulates the native mixed-form regression deck', async () => {
    const result = await simulate(deck('AREA=2 M 3 TEMP 40'));
    const current = result.dc!.current('Vd');
    expect(Math.abs(current - -1.83405211368208e-3)).toBeLessThan(1e-5 * 1.83405211368208e-3 + 1e-10);
  });

  it.each(['AREA=2 M', 'AREA=2 M nope', 'AREA=2 BOGUS 3', 'AREA=2 IC 0.1 IC 0.2', 'AREA 2 M 3 TEMP 40', 'AREA=2 M TEMP=40'])
  ('rejects malformed or ambiguous fields %s with element context', async fields => {
    await expect(simulate(deck(fields))).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 3, context: `D1 d 0 DM ${fields}` });
  });

  it('preserves the IC guard and parameter semantics', () => {
    expect(parseDiodeInstanceParams(['D1', 'd', '0', 'DM', 'AREA=2', 'PJ', '4', 'M', '3', 'IC', '0.2', 'TEMP', '40', 'DTEMP', '2'], 4))
      .toEqual({ AREA: 2, PJ: 4, M: 3, IC: 0.2, TEMP: 40, DTEMP: 2 });
  });

  it('preserves thermal-node disambiguation', () => {
    const tokens = ['D1', 'd', '0', 'tj', 'DM', 'AREA=2', 'M', '3', 'THERMAL'];
    expect(diodeModelIndex(tokens)).toBe(4);
    expect(parseDiodeInstanceParams(tokens, 5)).toEqual({ AREA: 2, M: 3, THERMAL: 1 });
  });

  it('preserves thermal-node errors', async () => {
    const text = deck('AREA=2 M nope').replace('D1 d 0 DM', 'D1 d 0 tj DM');
    await expect(simulate(text)).rejects.toMatchObject({ code: 'PARSE_ERROR', line: 3, context: 'D1 d 0 tj DM AREA=2 M nope' });
  });

  it('preserves TEMP precedence over DTEMP and IC behavior', async () => {
    const mixed = await simulate(deck('AREA=2 M 3 TEMP 40 DTEMP 10 IC 0.2'));
    const assigned = await simulate(deck('AREA=2 M=3 TEMP=40 DTEMP=10 IC=0.2'));
    const control = await simulate(deck('AREA=2 M=3 TEMP=40'));
    expect(mixed.dc!.current('Vd')).toBe(assigned.dc!.current('Vd'));
    expect(mixed.dc!.current('Vd')).toBe(control.dc!.current('Vd'));
  });
});

describe.skipIf(!nativeAvailable)('ngspice-47 identical-deck oracle', () => {
  it.each([
    { mixed: 'M=3 AREA 2 TEMP 40', assigned: 'M=3 AREA=2 TEMP=40', bias: 0.6, analysis: '.op' },
    { mixed: 'AREA=2 M 3 TEMP 40', assigned: 'AREA=2 M=3 TEMP=40', bias: 0.6, analysis: '.op' },
    { mixed: 'AREA=0.5 M 2 DTEMP 5 PJ 3 IC 0.1', assigned: 'AREA=0.5 M=2 DTEMP=5 PJ=3 IC=0.1', bias: 0.5, analysis: '.op' },
    { mixed: 'AREA=2 M 3 TEMP 40', assigned: 'AREA=2 M=3 TEMP=40', bias: 0, analysis: '.dc Vd 0.4 0.7 0.1' },
  ])('matches native for $mixed $analysis', async ({ mixed, assigned, bias, analysis }) => {
    const text = deck(mixed, bias, analysis);
    const reference = native(text);
    const result = await simulate(text);
    const equivalent = await simulate(deck(assigned, bias, analysis));
    const baseline = await simulate(deck('', bias, analysis));
    const actual = analysis === '.op' ? [result.dc!.current('Vd')] : Array.from(result.dcSweep!.current('Vd'));
    const assignedValues = analysis === '.op' ? [equivalent.dc!.current('Vd')] : Array.from(equivalent.dcSweep!.current('Vd'));
    const defaultValues = analysis === '.op' ? [baseline.dc!.current('Vd')] : Array.from(baseline.dcSweep!.current('Vd'));
    expect(reference.length).toBeGreaterThan(0);
    expect(actual).toHaveLength(reference.length);
    expect(actual).toEqual(assignedValues);
    expect(actual.some((value, i) => Math.abs(value - defaultValues[i]) > 1e-9)).toBe(true);
    const errors = actual.map((value, i) => Math.abs(value - reference[i]));
    const relative = errors.map((value, i) => value / Math.abs(reference[i]));
    console.info(JSON.stringify({ mixed, analysis, reference, actual, maxAbs: Math.max(...errors), rmsAbs: Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length), maxRel: Math.max(...relative), rmsRel: Math.sqrt(relative.reduce((a, b) => a + b * b, 0) / relative.length) }));
    errors.forEach((value, i) => expect(value).toBeLessThanOrEqual(1e-5 * Math.abs(reference[i]) + 1e-10));
  });
});
