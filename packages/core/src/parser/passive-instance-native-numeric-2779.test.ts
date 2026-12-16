import { describe, expect, it } from 'vitest';
import { parse } from './index.js';
import { parsePassiveElement } from './passive-parser.js';
import { parseNumber } from './tokenizer.js';
import { simulate } from '../simulate.js';

const acDeck = (element: string) => `Passive AC\nV1 n 0 AC 1\n${element}\n.ac lin 1 1 1\n.end`;
const near = (actual: number, expected: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(expected) * 1e-5));
};

describe('passive instance native numeric semantics (#2779)', () => {
  it('parses C and L assignments through public API without changing primary RKM', () => {
    const netlist = parse('passive\nC1 n 0 1u M=1k5 IC=-2m5\nL1 n 0 1k5 M=1k5 IC=-2m5\n.end').toNetlist();
    expect(netlist).toMatch(/M=1000/i);
    expect(netlist).toMatch(/IC=-0\.002/i);
    expect(netlist).toMatch(/L1 n 0 1500/i);
    expect(parseNumber('1k5')).toBe(1500);
    expect(parsePassiveElement(['C1', 'n', '0', 'C=1k5'], 3, 'C').value).toBe(1500);
    expect(parsePassiveElement(['L1', 'n', '0', '1uH', 'coil', 'M=1k5'], 3, 'L'))
      .toMatchObject({ value: 1e-6, modelName: 'coil', params: { M: 1000 } });
  });

  it.each(['C', 'L'] as const)('reads native instance numeric values for %s', kind => {
    for (const [literal, expected] of [['1k5', 1000], ['+2.5e1', 25], ['1e2k', 100000], ['-2m5', -0.002]] as const) {
      expect(parsePassiveElement([`${kind}1`, 'n', '0', '1', `IC=${literal}`], 3, kind).params.IC).toBe(expected);
    }
  });

  it('matches ngspice capacitor AC M=1k5 and differs from 1500', async () => {
    const read = async (m: string) => (await simulate(acDeck(`C1 n 0 1u M=${m}`))).ac!.current('V1')[0].magnitude;
    const actual = await read('1k5');
    near(actual, 6.28319e-3);
    expect(actual).toBe(await read('1k'));
    expect(actual).not.toBe(await read('1500'));
  });

  it('matches ngspice inductor multiplier AC', async () => {
    const read = async (m: string) => (await simulate(`inductor AC\nV1 in 0 AC 1\nR1 in n 1\nL1 n 0 1 M=${m} IC=-2m5\n.ac lin 1 1 1\n.end`)).ac!.current('V1')[0].magnitude;
    const actual = await read('1k5');
    near(actual, Math.hypot(-9.99961e-1, 6.282937e-3));
    expect(actual).toBe(await read('1k'));
    expect(actual).not.toBe(await read('1500'));
  });

  it('uses the native IC value in transient simulation', async () => {
    const deck = (ic: string) => `inductor IC\nL1 n 0 1 IC=${ic}\nR1 n 0 1\n.tran 1u 2u UIC\n.end`;
    const actual = (await simulate(deck('-2m5'))).transient!.voltage('n');
    const expected = (await simulate(deck('-2m'))).transient!.voltage('n');
    near(actual[0], 0.002); // ngspice-47 at t=2e-10 s
    expect(actual).toEqual(expected);
  });
});
