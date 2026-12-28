import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BJT } from './bjt.js';
import { InvalidCircuitError } from '../errors.js';
import { simulate } from '../simulate.js';

const oracle = JSON.parse(readFileSync(new URL('../../../../benchmarks/bjt-rolloff-3143/oracle.json', import.meta.url), 'utf8')) as {
  name: string; deck: string; values: Record<string, number[]>;
}[];

describe('BJT roll-off temperature coefficients #3143', () => {
  it('scales both knee currents with the ngspice temperature polynomial', () => {
    const device = new BJT('Q1', [0, 1, -1], {
      IKF: 0.001, IKR: 0.002, TIKF1: 0.002, TIKF2: 0.00001,
      TIKR1: -0.001, TIKR2: 0.00002,
    }, { AREA: 2, M: 3 });
    device.setTemperature(100);
    expect(device.params.IKF).toBeCloseTo(0.006 * (1 + 0.002 * 73 + 0.00001 * 73 ** 2), 14);
    expect(device.params.IKR).toBeCloseTo(0.012 * (1 - 0.001 * 73 + 0.00002 * 73 ** 2), 14);
    device.setTemperature(27);
    expect(device.params.IKF).toBeCloseTo(0.006, 14);
    expect(device.params.IKR).toBeCloseTo(0.012, 14);
  });

  it.each(oracle)('matches ngspice-47 source currents: $name', async ({ deck, values }) => {
    const result = await simulate(deck);
    for (const [signal, expected] of Object.entries(values)) {
      const source = signal.slice(2, -1);
      const actual = result.dcSweep ? Array.from(result.dcSweep.current(source)) : [result.dc!.current(source)];
      expect(actual).toHaveLength(expected.length);
      expected.forEach((value, i) => {
        expect(Math.abs(actual[i] - value)).toBeLessThanOrEqual(Math.max(1e-12, Math.abs(value) * 1e-6));
      });
    }
  });

  it('rejects invalid temperature-adjusted currents without mutating state', () => {
    const device = new BJT('Q1', [0, 1, -1], { IKF: 1e-3, IKR: 2e-3, TIKF1: -0.02 });
    const before = { ...device.params };
    expect(() => device.setTemperature(100)).toThrow(InvalidCircuitError);
    expect(device.getTemperature()).toBe(27);
    expect(device.params).toEqual(before);
    device.setTemperature(0);
    expect(device.params.IKF).toBeCloseTo(0.00154, 14);
  });

  it('treats omitted and zero knee currents as infinite even with coefficients', () => {
    const cases: Record<string, number>[] = [{}, { IKF: 0, IKR: 0 }];
    for (const knees of cases) {
      const device = new BJT('Q1', [0, 1, -1], { ...knees, TIKF1: -1, TIKR1: -1 });
      device.setTemperature(100);
      expect(device.params.IKF).toBe(Infinity);
      expect(device.params.IKR).toBe(Infinity);
    }
  });

  it.each(['NPN', 'PNP'])('observes each coefficient in its injection direction for %s', async polarity => {
    for (const [mode, labels] of [['forward', ['tikf1', 'tikf2']], ['reverse', ['tikr1', 'tikr2']]] as const) {
      const get = (label: string) => oracle.find(x => x.name === `${polarity}-${mode}-100-${label}-op`)!;
      const baseline = get('zero');
      const base = (await simulate(baseline.deck)).dc!.current('vc');
      for (const label of labels) {
        const record = get(label);
        const current = (await simulate(record.deck)).dc!.current('vc');
        expect(Math.abs(record.values['i(vc)'][0] - baseline.values['i(vc)'][0])).toBeGreaterThan(1e-3);
        expect(Math.abs(current - base)).toBeGreaterThan(1e-3);
      }
    }
  });

  it.each(['TEMP=100', 'DTEMP=73'])('applies %s independently of circuit temperature', async instance => {
    const record = oracle.find(x => x.name === 'NPN-forward-100-combined-op')!;
    const input = record.deck.replace('QM 2 M=3', `QM 2 M=3 ${instance}`).replace('temp=100', 'temp=27');
    const actual = (await simulate(input)).dc!;
    for (const [signal, values] of Object.entries(record.values)) {
      expect(Math.abs(actual.current(signal.slice(2, -1)) - values[0]))
        .toBeLessThanOrEqual(Math.max(1e-12, Math.abs(values[0]) * 1e-6));
    }
  });
});
