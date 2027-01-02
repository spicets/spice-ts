import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { simulate } from '../simulate.js';
import { resolveVdmosModel } from './vdmos-model.js';

const deck = (parameters: string) => `VDMOS alias precedence
Vd d 0 5
Vg g 0 4
M1 d g 0 power
.model power vdmos (kp=1 ${parameters})
.op
.end
`;

const fixtureDir = new URL('../../../../benchmarks/fixtures/issue-3208/', import.meta.url);
const { references } = JSON.parse(readFileSync(new URL('reference.json', fixtureDir), 'utf8')) as {
  references: { id: string; sha256: string; op: number[][]; dc: number[][] }[];
};
const errors: { absolute: number; relative: number | undefined }[] = [];
afterAll(() => {
  if (!process.env.VDMOS_3208_REPORT || !errors.length) return;
  const absolute = errors.map(e => e.absolute);
  const relative = errors.flatMap(e => e.relative === undefined ? [] : [e.relative]);
  const stats = (values: number[]) => ({
    max: Math.max(...values),
    rms: Math.sqrt(values.reduce((sum, value) => sum + value ** 2, 0) / values.length),
  });
  console.log('VDMOS 3208 parity', { samples: errors.length, relativeSamples: relative.length, absolute: stats(absolute), relative: stats(relative) });
});
function compare(actual: number, expected: number, label: string) {
  const absolute = Math.abs(actual - expected);
  errors.push({ absolute, relative: expected === 0 ? undefined : absolute / Math.abs(expected) });
  expect.soft(Number.isFinite(actual), label).toBe(true);
  expect.soft(absolute, label).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(expected));
}

describe('VDMOS model final assignment (#3208)', () => {
  for (const reference of references) {
    it(`matches ngspice OP and DC for ${reference.id}`, async () => {
      const text = readFileSync(new URL(`${reference.id}.cir`, fixtureDir), 'utf8');
      expect(createHash('sha256').update(text).digest('hex')).toBe(reference.sha256);
      const result = await simulate(text);
      const op = reference.op[0];
      [result.dc!.voltage('d'), result.dc!.voltage('g'), result.dc!.current('vd'), result.dc!.current('vg')]
        .forEach((value, i) => compare(value, op[i + 1], `${reference.id} op ${i}`));
      expect(result.dcSweep!.sweepValues.length).toBe(reference.dc.length);
      reference.dc.forEach((row, i) => {
        const actual = [result.dcSweep!.sweepValues[i], result.dcSweep!.voltage('d')[i],
          result.dcSweep!.voltage('g')[i], result.dcSweep!.current('vd')[i], result.dcSweep!.current('vg')[i]];
        actual.forEach((value, j) => compare(value, row[j], `${reference.id} dc ${i} ${j}`));
      });
    });
  }
  it.each([
    ['vto', 'vth0', 'vth0', 1, 2, 3],
    ['vth0', 'vto', 'vth0', 1, 2, 3],
    ['tcvth', 'vtotc', 'tcvth', 0.001, 0.002, 0.003],
    ['vtotc', 'tcvth', 'tcvth', 0.001, 0.002, 0.003],
    ['mu', 'bex', 'mu', -1, -2, -3],
    ['bex', 'mu', 'mu', -1, -2, -3],
  ] as const)('resolves %s then %s then %s from text order', (first, second, field, a, b, c) => {
    for (const parameters of [
      `${first}=${a} ${second}=${b} ${first}=${c}`,
      `${first.toUpperCase()} ${a}\n+ ${second} ${b} ${first} ${c}`,
    ]) {
      const model = parse(deck(parameters)).compile().models.get('POWER')!;
      expect(resolveVdmosModel(model).model[field]).toBe(c);
    }
  });

  it.each([
    ['vto', 'vth0', 'vth0', 2, 3],
    ['tcvth', 'vtotc', 'tcvth', 0.002, 0.003],
    ['mu', 'bex', 'mu', -2, -3],
  ] as const)('preserves non-repeated %s and %s assignments', (canonical, alias, field, a, b) => {
    for (const [parameters, expected] of [
      [`${canonical}=${a}`, a], [`${alias}=${b}`, b],
      [`${canonical}=${a} ${alias}=${b}`, b], [`${alias}=${b} ${canonical}=${a}`, a],
      [`${canonical}=${a} ${alias}=${b} ${canonical}=${a} ${alias}=${b}`, b],
    ] as const) {
      const model = parse(deck(parameters)).compile().models.get('POWER')!;
      expect(resolveVdmosModel(model).model[field]).toBe(expected);
    }
  });

  it('uses the final threshold in public operating point simulation', async () => {
    const result = await simulate(deck('VTO=1 VTH0=2 VTO=3'));
    expect(Math.abs(result.dc!.current('Vd') - (-0.500004539890933))).toBeLessThan(1e-8 + 1e-5 * 0.500004539890933);
  });
});
