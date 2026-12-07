import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';
import { preprocess } from './preprocessor.js';
import { lowerBehavioralCapacitors } from './behavioral-capacitor.js';
import { ParseError } from '../errors.js';
const oracle = JSON.parse(readFileSync(new URL('./charge-test/oracle.json', import.meta.url), 'utf8')) as Record<string, { deck: string; rows: number[][] }>;

// Self-authored test circuit, MIT licensed.
it('simulates charge-defined linear RC through the public API', async () => {
  const result = await simulate(`charge RC
V1 in 0 PWL(0 0 1u 0 1.001u 1)
R1 in out 1k
C1 out 0 Q={1u*v(out)}
.tran 10u 2m
.end`);
  const tran = result.transient!;
  const out = tran.voltage('out');
  const i = tran.time.findIndex(t => t >= 0.001);
  expect(i).toBeGreaterThan(0);
  expect(out[i]).toBeCloseTo(1 - Math.exp(-(tran.time[i] - 1e-6) / 0.001), 2);
});

it('linearises cubic charge at a DC bias in AC', async () => {
  const result = await simulate(`charge AC
V1 in 0 DC 1 AC 1
R1 in out 1k
C1 out 0 Q={1u*v(out)+1u*v(out)*v(out)*v(out)}
.ac lin 1 1000 1000
.end`);
  const actual = result.ac!.voltage('out')[0];
  const omegaRC = 2 * Math.PI * 1000 * 1000 * 4e-6;
  expect(actual.magnitude).toBeCloseTo(1 / Math.sqrt(1 + omegaRC ** 2), 3);
  const ngspiceMagnitude = Math.hypot(1.580641112716830e-3, -3.972584406138806e-2);
  console.info(`AC magnitude actual=${actual.magnitude} ngspice=${ngspiceMagnitude} analytic=${1 / Math.sqrt(1 + omegaRC ** 2)}`);
  expect(Math.abs(actual.magnitude - ngspiceMagnitude) / ngspiceMagnitude).toBeLessThan(0.01);
});

it.each(Object.entries(oracle))('matches ngspice-47 OP and transient: %s', async (name, fixture) => {
  const op = (await simulate(fixture.deck.replace('.tran 10u 2m', '.op'))).dc!;
  expect(Math.abs(op.voltage('out') - fixture.rows[0][1])).toBeLessThan(1e-8);
  expect(Math.abs(op.current('V1') - fixture.rows[0][2])).toBeLessThan(1e-8);
  const tran = (await simulate(fixture.deck)).transient!;
  const signals = [tran.voltage('out'), tran.current('V1')];
  for (let signal = 0; signal < signals.length; signal++) {
    const ref = fixture.rows.map(row => row[signal + 1]);
    const peak = Math.max(...ref.map(Math.abs), 1e-12);
    const errors: number[] = [];
    let hi = 1;
    for (const [t, voltage, current] of fixture.rows) {
      while (hi < tran.time.length - 1 && tran.time[hi] < t) hi++;
      if (t > tran.time[hi]) continue;
      const lo = hi - 1;
      const span = tran.time[hi] - tran.time[lo];
      const weight = span ? (t - tran.time[lo]) / span : 0;
      const actual = signals[signal][lo] + weight * (signals[signal][hi] - signals[signal][lo]);
      expect(Number.isFinite(actual)).toBe(true);
      errors.push(Math.abs(actual - (signal ? current : voltage)) / peak);
    }
    const max = Math.max(...errors);
    const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
    console.info(`${name} ${signal ? 'i(V1)' : 'v(out)'} matched=${errors.length} max=${max} rms=${rms}`);
    expect(errors.length).toBeGreaterThan(100);
    expect(max).toBeLessThan(0.01);
  }
});

it('matches a conventional linear capacitor', async () => {
  const charge = (await simulate(oracle.linear.deck)).transient!;
  const ordinary = (await simulate(oracle.linear.deck.replace('Q={1u*v(out)}', '1u'))).transient!;
  const out = charge.voltage('out');
  const expected = ordinary.voltage('out');
  let max = 0;
  for (let i = 0; i < charge.time.length; i++) {
    let j = 1;
    while (j < ordinary.time.length - 1 && ordinary.time[j] < charge.time[i]) j++;
    const w = (charge.time[i] - ordinary.time[j - 1]) / (ordinary.time[j] - ordinary.time[j - 1]);
    max = Math.max(max, Math.abs(out[i] - expected[j - 1] - w * (expected[j] - expected[j - 1])));
  }
  expect(max).toBeLessThan(0.01);
});

it.each(['Q=1u*v(a)', 'Q={}', 'Q={1u} C={2u}', 'C={2u} Q={1u}', 'Q={1u} m=2', 'Q={1u} temp=30'])('rejects invalid charge form %s', async value => {
  await expect(preprocess(`bad charge\nCbad a 0 ${value}\n.end`)).rejects.toMatchObject({ name: 'ParseError', line: 2 });
  await expect(preprocess(`bad charge\nCbad a 0 ${value}\n.end`)).rejects.toBeInstanceOf(ParseError);
});

it('folds comments and continuation and avoids generated names', () => {
  const result = lowerBehavioralCapacitors([
    { text: 'Ctest p n ; comment', line: 2 },
    { text: '* comment', line: 3 },
    { text: "+ Q='1u* $ comment", line: 4 },
    { text: "+ v(p,n)'", line: 5 },
    { text: 'R1 __behavioral_cap_0_1 0 1k', line: 6 },
  ]);
  expect(result[0].text).toContain('__behavioral_cap_1_1');
  expect(result[2].text).toContain('1u* v(p,n)');
  expect(result[0].line).toBe(2);
});
